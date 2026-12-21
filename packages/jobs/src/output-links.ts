import type { Db } from '@shipwords/core/db/client';
import { and, eq } from 'drizzle-orm';
import type { StoredOutput } from './lifecycle';
import type { JobPart, ModelDefinition } from './models';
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

async function originalIndex(db: Db, job: JobRow, key: string) {
  const [step] = await db
    .select({ result: jobSteps.result })
    .from(jobSteps)
    .where(and(eq(jobSteps.runId, job.id), eq(jobSteps.name, 'compose')));
  const original = (step?.result as { v?: StoredOutput[] } | null)?.v;
  if (original) return Array.isArray(original) ? original.findIndex((o) => o?.key === key) : -1;
  // Imported jobs predate durable steps. Their composer wrote one file per video segment before the final pair.
  const parts = (JSON.parse(job.inputJson) as { parts?: JobPart[] }).parts;
  if (!Array.isArray(parts) || !parts.length) return -1;
  const start = parts.filter((p) => p && p.kind !== 'image').length;
  if (start === 0) return -1;
  return [start, start + 1].findIndex((n) => key === `jobs/${job.id}/${n}.mp4`);
}

/** Only called for successful jobs. Never use an arbitrary key from the URL or the stored JSON as a redirect. */
export async function latestVideoKey(db: Db, store: ObjectStore, job: JobRow, key: string) {
  const outputs = JSON.parse(job.outputsJson ?? '[]') as StoredOutput[];
  if (!Array.isArray(outputs)) return null;
  const prefix = `jobs/${job.id}/`;
  if (!key.startsWith(prefix)) return null;
  const file = key.slice(prefix.length);
  const stable = /^latest-([01])\.mp4$/.exec(file);
  const redo = redoName.exec(file);
  let index = outputs.findIndex((o) => o?.key === key);
  if (stable) index = Number(stable[1]);
  else if (index < 0 && redo) {
    if (!(await store.head(key))) return null;
    index = Number(redo[1]);
  } else if (index < 0 && /^\d+\.mp4$/.test(file)) {
    index = await originalIndex(db, job, key);
  }
  const output = outputs[index];
  if (
    (index !== 0 && index !== 1) ||
    output?.mediaType !== 'video/mp4' ||
    typeof output.key !== 'string' ||
    !output.key.startsWith(prefix)
  )
    return null;
  const target = output.key.slice(prefix.length);
  if (/^[1-9]\d*\.mp4$/.test(target))
    return (await originalIndex(db, job, output.key)) === index ? output.key : null;
  return redoName.exec(target)?.[1] === String(index) ? output.key : null;
}
