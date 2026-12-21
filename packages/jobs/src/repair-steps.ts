import {
  activeJob,
  appendUpstreamJob,
  cancelAll,
  loadJob,
  SKIPPED_UPSTREAM,
  type StoredOutput,
  upstreamIds,
} from './lifecycle';
import { type FacePoint, partsOf, type SlotKind } from './models';
import {
  checkPoints,
  checkWindows,
  fitAspect,
  improvesRepair,
  judgeCheck,
  judgeLikeness,
  likenessAsks,
  likenessShots,
  missedAfterLikeness,
  nextIsolatedPass,
  nextRepairPass,
  photoOf,
  type RepairPass,
  repairInput,
  repairTarget,
  repairTargets,
  resolvedRepairUrl,
  shotFrames,
} from './repair';
import type { RunnerDeps, StepRunner } from './runner';
import type { JobRow } from './schema';
import type { PollResult, SubmitInput, UpstreamAdapter } from './upstream';
import { UpstreamError } from './upstream';

// Repair passes after compose (segment.repair) and the likeness check that can ask for them. Run inside one job's runner:
// RepairContext carries what they share with it. Step names are replay keys and must not change.

export interface SegmentCheck {
  maxSimilarity: number;
  /** Missing on checks cached by older versions (per-second SSIM): those jobs are delivered unchecked. */
  original?: string;
  faces?: Readonly<Record<string, FacePoint | readonly FacePoint[]>>;
  seconds: number;
  /** The segment has repair passes; missing on loads cached by older versions, whose missed swaps are refunded as before. */
  repair?: boolean;
  /** Pinned at load: a replay must not change which task a cached round belongs to. */
  isolateFailures?: boolean;
  /**
   * The segment has a likeness check (repair.likeness); missing on loads cached by older versions. A job already in its repair passes
   * when likeness shipped must not start checking it on replay: a new miss would change which pass its cached steps belong to.
   */
  likeness?: boolean;
}

/** What repair passes share with the job's runner. */
export interface RepairContext {
  deps: RunnerDeps;
  jobId: string;
  step: StepRunner;
  adapter: UpstreamAdapter;
  /** The model ID from the cached load; the repair config is read from the current config. */
  modelId: string;
  checks: Record<string, SegmentCheck> | undefined;
  /** Segments in the job: repair tasks are recorded in upstream_job_id after them. */
  partCount: number;
  deadline: number;
  fail: (code: string, message: string) => Promise<unknown>;
  timeOut: () => Promise<unknown>;
  submitInput: (job: JobRow, index: number) => SubmitInput;
  pollUntilDone: (
    upstreamJobId: string,
    label: string | null,
  ) => Promise<Exclude<PollResult, { state: 'running' }> | { state: 'stopped' } | { state: 'timeout' }>;
  /** Mark the job for a human look after it is delivered (people still missed or on the wrong face). */
  review: (reason: string) => void;
  /** The prep result of a slot's view (repair.photoView), or undefined when the slot has no such view. */
  prepPhoto: (slot: string, view: number) => string | undefined;
}

/** A slot's photo for repair passes and the likeness check: its repair.photoView prep view when it has one, else the image the segment sent. */
function identityPhoto(
  ctx: RepairContext,
  view: number | undefined,
  references: SubmitInput['references'],
  slots: readonly string[],
  slot: string,
): string {
  return (view !== undefined ? ctx.prepPhoto(slot, view) : undefined) ?? photoOf(references, slots, slot)!;
}

/** A likeness check: slots that don't look like their photo (or look more like someone else's), and slots that clearly do. */
interface Likeness {
  missed: string[];
  passed: string[];
  /** Slots whose face looks more like another filled slot's photo than their own: the model put the wrong person there. */
  swapped: string[];
}

const NO_LIKENESS: Likeness = { missed: [], passed: [], swapped: [] };

function rejectedInput(code: string): boolean {
  return code === 'YIR_INPUT_REJECTED' || code === 'YIR_CONTENT_REJECTED';
}

/** A new paid attempt needs a confirmed terminal execution failure AND a final zero bill. */
async function freeFailure(adapter: UpstreamAdapter, id: string): Promise<boolean> {
  if (!adapter.cost) return false;
  try {
    const status = await adapter.poll(id, 0);
    if (status.state !== 'failed' || status.code !== 'YIR_EXECUTION_FAILED') return false;
    const cost = await adapter.cost(id);
    return cost.settled && /^0(?:\.0+)?$/.test(cost.usd);
  } catch {
    return false;
  }
}

/**
 * Filled slots of a composed video that don't look enough like their photos (repair.likeness), each scored on the face in its spot over
 * its likeness shots, and against every other filled person's photo on the same face: a face clearly closer to someone else's photo
 * (by more than repair.swapMargin, default SWAP_MARGIN) is a swap.
 * Soft by design: a check error or a photo with no face counts as no miss, so this only ever adds repair passes, never fails or refunds.
 */
async function unlike(
  ctx: RepairContext,
  stepName: string,
  partId: string,
  index: number,
  key: string,
): Promise<Likeness> {
  const { deps, jobId, step } = ctx;
  const effect = deps.models.find((m) => m.id === ctx.modelId)?.effect;
  const segment = effect?.segments.find((candidate) => candidate.id === partId);
  const repair = segment?.repair;
  const fps = effect?.compose?.fps;
  if (
    !ctx.checks?.[partId]?.likeness ||
    !repair?.likeness ||
    repair.onMiss !== 'deliver' ||
    !segment?.cuts ||
    !fps ||
    !deps.composer
  )
    return NO_LIKENESS;
  const result = await step
    .do(stepName, async (): Promise<Likeness> => {
      const row = await activeJob(deps.db, jobId);
      if (!row) return NO_LIKENESS;
      const model = deps.models.find((m) => m.id === row.modelId)!;
      const part = partsOf(row, model)[index]!;
      const filled = part.slots ?? [];
      const references = ctx.submitInput(row, index).references;
      const asks = likenessAsks({ ...segment, repair }, fps, filled, part.kinds ?? {});
      if (asks.length === 0) return NO_LIKENESS;
      // Site uploads (the photo itself when prep fell back to it) are read from the bucket, not over HTTP from the site.
      const files = deps.fileUrl?.('') ?? null;
      const photo = (slot: string) => {
        const url = identityPhoto(ctx, repair.photoView, references, filled, slot);
        return files && url.startsWith(files) ? { key: url.slice(files.length) } : { url };
      };
      const people = asks.flatMap(({ photos, ranges, spots }) =>
        photos.map((who) => ({ photo: photo(who), ranges, ...(spots ? { spots } : {}) })),
      );
      const scores = await deps.composer!.likeness({ jobId, key, people });
      deps.log?.('likeness checked', {
        jobId,
        part: partId,
        key,
        slots: asks.map(({ slot }) => slot),
        scores,
      });
      return judgeLikeness(asks, scores, repair.swapMargin);
    })
    .catch((error: unknown) => {
      deps.log?.('likeness check errored', { jobId, part: partId, key, error: String(error) });
      return NO_LIKENESS;
    });
  // Steps cached by versions before the swap check returned the missed slots alone.
  return Array.isArray(result) ? { missed: result as string[], passed: [], swapped: [] } : result;
}

/**
 * Repair passes after compose for a segment whose check found original people, or whose people don't look enough like their photos
 * (segment.repair, the only segment, so the composed video shares the original clip's timeline). Each pass cuts the shots of one missed slot out of the composed video, has the replace model
 * re-render them with the photos, puts them back and checks every filled slot again; nextRepairPass picks whole frame or one person's box.
 * The upstream tasks are recorded after the segments, so cancel, abort and cost cover them. When the passes run out, the model rejects
 * or fails a pass, or nothing is left that a pass can cover, the job fails swap_not_applied with a refund; under repair.onMiss
 * 'deliver' it delivers the best checked version instead, and so on a timeout or a check error during the passes.
 * Returns the delivered outputs (the compose keys, overwritten), or null if the job has ended.
 */
export async function repairOutputs(
  ctx: RepairContext,
  partId: string,
  index: number,
  check: SegmentCheck,
  initial: string[],
  composed: StoredOutput[],
  initialWhere: Readonly<Record<string, readonly number[]>> = {},
): Promise<StoredOutput[] | null> {
  const { deps, jobId, step, adapter, deadline, fail, timeOut, pollUntilDone } = ctx;
  let missed = initial;
  let where: Readonly<Record<string, readonly number[]>> = initialWhere;
  const notApplied = (why: string) => () =>
    fail(
      'swap_not_applied',
      `${partId} still shows an original face after repair (${why}): ${missed.join(', ')}`.slice(0, 500),
    );
  // Read from the current config: the repair functions can't be cached in a step. A config that dropped repair refunds as before.
  const effect = deps.models.find((m) => m.id === ctx.modelId)?.effect;
  const segment = effect?.segments.find((candidate) => candidate.id === partId);
  const repair = segment?.repair;
  const compose = effect?.compose;
  if (!segment?.cuts || !repair || !compose || !check.original || !check.faces) {
    // Nothing missed the swap: deliver as composed, a likeness miss alone is never refunded.
    if (initial.length === 0) return composed;
    await notApplied('repair is no longer configured')();
    return null;
  }
  const { width, height, fps } = compose;
  const { cuts } = segment;
  const work = (name: string) => `jobs/${jobId}/repair-${partId}-${name}.mp4`;
  const passes: RepairPass[] = [];
  let current = composed[0]!.key;
  let silent = composed[1]!.key;
  const scored = likenessShots(repair);
  const first = await unlike(ctx, `likeness:${partId}`, partId, index, current);
  missed = missedAfterLikeness(
    [...initial, ...first.missed.filter((slot) => !initial.includes(slot))],
    initial,
    first,
    where,
    scored,
  );
  // Slots the last likeness check missed: their passes go to the shots it scored (and where the original was seen).
  let unlikeMissed = first.missed;
  const focus = () =>
    Object.fromEntries(unlikeMissed.map((slot) => [slot, [...(where[slot] ?? []), ...(scored[slot] ?? [])]]));
  if (first.swapped.length > 0)
    deps.log?.('faces swapped between slots', { jobId, part: partId, slots: first.swapped });
  if (missed.length === 0) return composed;
  const isolated = check.isolateFailures && repair.onMiss === 'deliver';
  let likeness = first;
  let targets = isolated ? repairTargets(repair, missed, where, first) : [];
  const blocked = new Set<string>();
  const failures: string[] = [];
  /** Copy a version over the compose keys (the delivered outputs). */
  const deliver = (stepName: string, song: string, quiet: string) =>
    step.do(stepName, async () => {
      for (const [output, source] of [
        [composed[0]!, song],
        [composed[1]!, quiet],
      ] as const) {
        if (source === output.key) continue;
        const object = await deps.bucket.get(source);
        if (!object) throw new Error(`repair output missing: ${source}`);
        await deps.bucket.put(output.key, await object.arrayBuffer(), {
          contentType: 'video/mp4',
        });
      }
      return true;
    });
  // The checked version with the fewest missed people so far; a tie keeps the earlier one.
  let best = { song: current, silent, missed, swapped: first.swapped };
  /**
   * The passes can't finish the swap. By default the job fails (`failure`, with a refund); under onMiss 'deliver' the paid render
   * has been charged, so the best checked version is delivered and the credits are kept.
   */
  const giveUp = async (why: string, failure: () => Promise<unknown>): Promise<StoredOutput[] | null> => {
    if (repair.onMiss !== 'deliver') {
      await failure();
      return null;
    }
    deps.log?.('repair gave up, delivering the best version', {
      jobId,
      part: partId,
      why,
      missed: best.missed.length,
    });
    ctx.review(
      `${partId}: delivered with ${best.missed.join(', ') || 'nobody'} not swapped or not like their photo` +
        (best.swapped.length ? ` (${best.swapped.join(', ')} on another person's face)` : '') +
        ` after ${[why, ...failures].join('; ')}`,
    );
    // A pass can still be running upstream (the deadline passed while polling it): cancel it as a failure would, so it stops billing.
    await step.do(`repair:${partId}:cancel-passes`, async () => {
      const row = await loadJob(deps.db, jobId);
      if (row) await cancelAll(adapter, upstreamIds(row));
      return true;
    });
    return (await deliver(`repair:${partId}:deliver-best`, best.song, best.silent)) ? composed : null;
  };
  const runPasses = async (): Promise<StoredOutput[] | null> => {
    for (let round = 0; round < repair.rounds; round++) {
      const label = `repair:${partId}:${round}`;
      const job = await step.do(`${label}:plan`, async () => {
        const row = await activeJob(deps.db, jobId);
        if (!row) return null;
        const model = deps.models.find((m) => m.id === row.modelId)!;
        const part = partsOf(row, model)[index]!;
        const references = ctx.submitInput(row, index).references;
        const slots = part.slots ?? [];
        return {
          slots,
          photos: slots.map((slot) => identityPhoto(ctx, repair.photoView, references, slots, slot)),
          kinds: part.kinds ?? {},
        };
      });
      if (!job) return null;
      // The chosen pass and the frames it covers are stored with the round: its extract, submit and store steps are cached, so a replay,
      // or a resume after the planner or the timeline (cuts, frame size) changed, must put that clip back into the same frames.
      // Rounds cached before this step existed plan again with the current rules; deploy such a change when no job is between repair steps.
      const planned = await step.do(`${label}:pass`, async () => {
        const pass = isolated
          ? nextIsolatedPass(targets, passes, blocked)
          : nextRepairPass(repair, job.slots, missed, passes, where, focus());
        if (!pass) return null;
        return {
          pass,
          geometry: {
            ranges: shotFrames(cuts, segment.target!, fps, pass.shots),
            // The box is cut at the replace model's aspect so it renders all of it and lines up when blended back.
            ...(pass.crop
              ? { crop: repair.aspect ? fitAspect(pass.crop, repair.aspect, width, height) : pass.crop }
              : {}),
            width,
            height,
            fps,
          },
        };
      });
      if (!planned) {
        const why = isolated ? 'no more eligible repairs' : 'no pass covers them';
        return giveUp(why, notApplied(why));
      }
      const { pass } = planned;
      passes.push(pass);
      const cut = { jobId, key: current, ...planned.geometry };
      const clip = await step.do(`${label}:extract`, async () => {
        const bytes = await deps.composer!.extract(cut);
        await deps.bucket.put(work(String(round)), bytes, { contentType: 'video/mp4' });
        return work(String(round));
      });
      const position = ctx.partCount + round;
      /** The pass's recorded upstream ID, if the slot was filled (by this call or a replay of it); done if the job ended. */
      const recorded = async () => {
        const row = await activeJob(deps.db, jobId);
        if (!row) return { done: true as const };
        const id = upstreamIds(row)[position];
        return id ? { upstreamJobId: id } : null;
      };
      const submitted = await step.do(`${label}:submit`, async (info) => {
        const row = await activeJob(deps.db, jobId);
        if (!row) return { done: true as const };
        const existing = upstreamIds(row)[position];
        if (existing) return { upstreamJobId: existing };
        // Past the deadline, a first attempt never submits; a later one may follow an attempt the upstream accepted, so it submits
        // again with the same key to recover that task, and the timeout that follows cancels it.
        if (Date.now() > deadline && (info?.attempt ?? 1) === 1) return { timeout: true as const };
        const input = repairInput(
          repair,
          pass,
          // Plans cached by versions before slot kinds have none: everyone is a person, as before.
          (job as { kinds?: Record<string, SlotKind> }).kinds ?? {},
          deps.fileUrl!(clip),
          pass.slots.map((slot) => job.photos[job.slots.indexOf(slot)]!),
          round,
        );
        try {
          if (isolated) {
            if (!input.references.every(({ url }) => resolvedRepairUrl(url)))
              return { rejected: 'invalid_repair_reference' };
            adapter.validate?.(input);
          }
          const { upstreamJobId } = await adapter.submit(input, `${jobId}:${partId}:repair:${round}`);
          if (await appendUpstreamJob(deps.db, jobId, position, upstreamJobId, deps.fence))
            return { upstreamJobId };
          // The slot was filled meanwhile, or the job ended: keep the recorded task, cancel a different one this call placed. With
          // the job active and the slot empty, this run may have lost the job to another that recovers this very task: retry.
          const now = await recorded();
          if (!now) throw new Error(`could not record repair task ${upstreamJobId} at ${position}`);
          if ('done' in now || now.upstreamJobId !== upstreamJobId)
            await adapter.cancel(upstreamJobId).catch(() => undefined);
          return now;
        } catch (error) {
          // A late error from an attempt another one already got past must not end the pass.
          const now = await recorded();
          if (now) return now;
          if (error instanceof UpstreamError && !error.retryable) {
            if (!isolated || !rejectedInput(error.code)) return { rejected: error.code };
            // Keep the next round's position contiguous even when no task was created. A replay
            // that recovers this placeholder must never poll it or count it as a real charge.
            const skipped = SKIPPED_UPSTREAM + error.code;
            if (await appendUpstreamJob(deps.db, jobId, position, skipped, deps.fence))
              return { upstreamJobId: skipped };
            const winner = await recorded();
            if (winner) return winner;
          }
          throw error;
        }
      });
      if ('done' in submitted) return null;
      if ('timeout' in submitted) return giveUp('timed out', timeOut);
      if ('rejected' in submitted) {
        const why = `pass ${round} rejected: ${submitted.rejected}`;
        return giveUp(why, notApplied(why));
      }
      const target = repairTarget(pass);
      if (isolated && submitted.upstreamJobId.startsWith(SKIPPED_UPSTREAM)) {
        blocked.add(target);
        failures.push(`${target} rejected: ${submitted.upstreamJobId.slice(SKIPPED_UPSTREAM.length)}`);
        continue;
      }
      const result = await pollUntilDone(submitted.upstreamJobId, label);
      if (result.state === 'stopped') return null;
      if (result.state === 'timeout') return giveUp('timed out', timeOut);
      if (result.state === 'failed' || !result.files[0]) {
        const why = `pass ${round} failed: ${result.state === 'failed' ? result.code : 'no output'}`;
        if (isolated) {
          const execution = result.state === 'failed' && result.code === 'YIR_EXECUTION_FAILED';
          // Unknown or shared configuration failures stop the run rather than spending on the same fault.
          if (result.state === 'failed' && !execution && !rejectedInput(result.code))
            return giveUp(why, notApplied(why));
          const retry =
            execution &&
            round + 1 < repair.rounds &&
            passes.filter((prior) => repairTarget(prior) === target).length === 1 &&
            (await step.do(`${label}:free-failure`, () => freeFailure(adapter, submitted.upstreamJobId)));
          if (!retry) blocked.add(target);
          failures.push(`${target} ${why}`);
          continue;
        }
        return giveUp(why, notApplied(why));
      }
      const file = result.files[0];
      const patchKey = await step.do(`${label}:store`, async () => {
        const response = await (deps.fetcher ?? fetch)(file.url);
        if (!response.ok || !response.body)
          throw new Error(`download repair ${round} failed: ${response.status}`);
        await deps.bucket.put(work(`${round}-out`), response.body, {
          contentType: 'video/mp4',
        });
        return work(`${round}-out`);
      });
      const patched = await step.do(`${label}:patch`, async () => {
        const { song, silent: quiet } = await deps.composer!.patch({
          ...cut,
          name: `${jobId}-repair-${partId}-${round}`,
          patchKey,
        });
        const meta = { contentType: 'video/mp4' };
        await deps.bucket.put(work(`${round}-song`), song, meta);
        await deps.bucket.put(work(`${round}-silent`), quiet, meta);
        return { song: work(`${round}-song`), silent: work(`${round}-silent`) };
      });
      const slots = job.slots.filter((slot) => check.faces![slot]);
      const { points, owners } = checkPoints(check.faces!, slots);
      const scores = await step
        .do(`${label}:check`, () =>
          deps.composer!.faces({
            jobId,
            key: patched.song,
            originalKey: check.original!,
            points,
            seconds: segment.target!,
            windows: checkWindows(points, owners, repair.shots, cuts, segment.target!),
          }),
        )
        .catch((error: unknown) => ({ errored: String(error) }));
      // An unchecked video may have lost people the last check passed, so it is never delivered; best is the last checked version.
      if ('errored' in scores)
        return giveUp(`pass ${round} could not be checked`, () =>
          fail(
            'check_failed',
            `${partId} repair ${round} could not be checked: ${scores.errored}`.slice(0, 500),
          ),
        );
      deps.log?.('repair pass checked', { jobId, part: partId, round, pass, scores });
      const unlikeNow = await unlike(ctx, `${label}:likeness`, partId, index, patched.song);
      const judged = judgeCheck(check.faces!, slots, scores, check.maxSimilarity, cuts);
      const candidate = missedAfterLikeness(job.slots, judged.missed, unlikeNow, judged.where, scored);
      if (isolated) {
        const remaining = repairTargets(repair, candidate, judged.where, unlikeNow);
        if (
          candidate.some((slot) => !missed.includes(slot)) ||
          !improvesRepair(targets, remaining, likeness, unlikeNow)
        )
          continue;
        targets = remaining;
        likeness = unlikeNow;
      }
      current = patched.song;
      silent = patched.silent;
      where = judged.where;
      missed = candidate;
      unlikeMissed = unlikeNow.missed;
      if (isolated || missed.length < best.missed.length)
        best = { song: current, silent, missed, swapped: unlikeNow.swapped };
      if (missed.length > 0) continue;
      return (await deliver(`${label}:deliver`, current, silent)) ? composed : null;
    }
    return giveUp(`${repair.rounds} passes`, notApplied(`${repair.rounds} passes`));
  };
  try {
    return await runPasses();
  } catch (error) {
    // A pass step that throws after its step retries (status reads, the download, the container's extract or patch) fails the
    // job with a refund through the fallback; under onMiss 'deliver' the paid render is delivered instead, as on any other miss.
    if (repair.onMiss !== 'deliver') throw error;
    return giveUp(`a pass errored: ${String(error)}`.slice(0, 300), () => Promise.reject(error));
  }
}
