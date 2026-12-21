import type { Db } from '@shipwords/core/db/client';
import { and, eq } from 'drizzle-orm';
import type { StoredOutput } from './lifecycle';
import type { ModelDefinition } from './models';
import { type JobRow, jobSteps } from './schema';
import type { ObjectStore } from './store';

const redoName = /^([01])-r\d+\.mp4$/;

/** Physical file numbers include the rendered segments. Stable and replacement links count only delivered outputs. */
export function stableVideos(job: JobRow, models?: readonly ModelDefinition[]): boolean {
  return models?.find((m) => m.id === job.modelId)?.effect?.compose?.stableLinks === true;
}

export function outputLink(
  job: JobRow,
  output: StoredOutput,
  index: number,
  models?: readonly ModelDefinition[],
) {
  return stableVideos(job, models) ? `jobs/${job.id}/latest-${index}.mp4` : output.key;
}

/** Start of the original pair, or null if both outputs were replaced before originalKey was saved. */
function pairStart(outputs: StoredOutput[], prefix: string) {
  let start: number | null = null;
  for (const [index, output] of outputs.entries()) {
    if (output?.mediaType !== 'video/mp4' || typeof output.key !== 'string' || !output.key.startsWith(prefix))
      return -1;
    const file = output.key.slice(prefix.length);
    const replacement = redoName.exec(file);
    if (replacement && Number(replacement[1]) !== index) return -1;
    const original = replacement ? output.originalKey : output.key;
    if (original === undefined) continue;
    if (typeof original !== 'string' || !original.startsWith(prefix)) return -1;
    const match = /^([1-9]\d*)\.mp4$/.exec(original.slice(prefix.length));
    if (!match) return -1;
    const n = Number(match[1]) - index;
    if (n < 1 || !Number.isSafeInteger(n) || (start !== null && n !== start)) return -1;
    start = n;
  }
  return start;
}

/** Both videos were replaced before the first keys were retained. Recover the old pair only for a numbered request. */
async function legacyIndex(db: Db, store: ObjectStore, job: JobRow, key: string, n: number) {
  const [step] = await db
    .select({ result: jobSteps.result })
    .from(jobSteps)
    .where(and(eq(jobSteps.runId, job.id), eq(jobSteps.name, 'compose')));
  const original = (step?.result as { v?: StoredOutput[] } | null)?.v;
  if (original) return Array.isArray(original) ? original.findIndex((o) => o?.key === key) : -1;
  // Old workers pruned the step. The composer wrote the last two numbered MP4s after the segment files.
  // A guessed number can only select a current deliverable, never the object at that number.
  const exists = (i: number) => store.head(`jobs/${job.id}/${i}.mp4`);
  if (!Number.isSafeInteger(n + 2) || !(await exists(n)) || (await exists(n + 2))) return -1;
  if (await exists(n + 1)) return 0;
  return n > 1 && (await exists(n - 1)) ? 1 : -1;
}

/** Only called for successful jobs. Never use an arbitrary key from the URL or the stored JSON as a redirect. */
export async function latestVideoKey(db: Db, store: ObjectStore, job: JobRow, key: string) {
  const outputs = JSON.parse(job.outputsJson ?? '[]') as StoredOutput[];
  if (!Array.isArray(outputs) || outputs.length !== 2) return null;
  const prefix = `jobs/${job.id}/`;
  if (!key.startsWith(prefix)) return null;
  const start = pairStart(outputs, prefix);
  if (start === -1) return null;
  const file = key.slice(prefix.length);
  const stable = /^latest-([01])\.mp4$/.exec(file);
  const redo = redoName.exec(file);
  let index: number;
  if (stable) index = Number(stable[1]);
  else if (redo) {
    index = Number(redo[1]);
    if (outputs[index]!.key !== key && !(await store.head(key))) return null;
  } else {
    const numbered = /^([1-9]\d*)\.mp4$/.exec(file);
    if (!numbered) return null;
    const n = Number(numbered[1]);
    index = start === null ? await legacyIndex(db, store, job, key, n) : n - start;
  }
  return index === 0 || index === 1 ? outputs[index]!.key : null;
}
