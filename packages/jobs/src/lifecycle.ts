import { refundSpend } from '@shipwords/core/credits/ledger';
import type { Db, Tx } from '@shipwords/core/db/client';
import { quotaCounters } from '@shipwords/core/db/schema';
import type { QuotaRule } from '@shipwords/core/quota/counters';
import { and, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { type JobRow, jobRuns, jobs, TERMINAL } from './schema';
import type { UpstreamAdapter } from './upstream';

// Every write to job state goes through here. Each state change is a conditional UPDATE;
// refunds and quota returns after failure or cancel settle on the final state, so they can be repeated and survive partial failure.

const ACTIVE: JobRow['status'][] = ['queued', 'submitted'];

export const spendKey = (jobId: string) => `job:${jobId}`;

/** Queue the job's run (worker.ts). Called in the transaction that creates the job; a second call is a no-op. */
export async function enqueueRun(db: Db | Tx, jobId: string): Promise<void> {
  await db.insert(jobRuns).values({ id: jobId }).onConflictDoNothing();
}

export async function loadJob(db: Db, jobId: string): Promise<JobRow | null> {
  const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  return row ?? null;
}

/**
 * The run claim a write is made under (worker.ts). A write with a fence only applies while that claim still holds the run's lease,
 * so a worker that lost its lease, but whose call is still running, can't change how the job ends. Handlers write without one.
 */
export interface Fence {
  runId: string;
  token: string;
}

function held(fence: Fence | undefined): SQL | undefined {
  if (!fence) return undefined;
  return sql`exists (select 1 from ${jobRuns} where ${jobRuns.id} = ${fence.runId} and ${jobRuns.lockedBy} = ${fence.token} and ${jobRuns.status} = 'pending' and ${jobRuns.lockedUntil} > ${Date.now()})`;
}

/** The job while it is still in progress; null once it has ended or is gone. */
export async function activeJob(db: Db, jobId: string): Promise<JobRow | null> {
  const job = await loadJob(db, jobId);
  return job && !TERMINAL.includes(job.status) ? job : null;
}

export async function markSubmitted(
  db: Db,
  jobId: string,
  upstreamJobId: string,
  fence?: Fence,
): Promise<boolean> {
  const result = await db
    .update(jobs)
    .set({ status: 'submitted', upstreamJobId, submittedAt: Date.now() })
    .where(and(eq(jobs.id, jobId), eq(jobs.status, 'queued'), held(fence)))
    .returning({ id: jobs.id });
  return result.length > 0;
}

/** upstream_job_id stores upstream task IDs comma-separated in segment order; a single-part job has one ID. */
/** Placeholder for a rejected prep or isolated repair submit: no upstream task, never polled or canceled. */
export const SKIPPED_UPSTREAM = 'skipped:';

export function upstreamIds(job: Pick<JobRow, 'upstreamJobId'>): string[] {
  return job.upstreamJobId ? job.upstreamJobId.split(',') : [];
}

/**
 * Record the upstream task ID for segment `index` (0-based). Segment 0 also advances the job to submitted;
 * later segments are appended only while the job is in progress and exactly the first `index` segments are recorded, so replays never duplicate or misalign.
 * Returns false if the job has ended (or was advanced elsewhere); the caller should cancel the upstream task it just submitted.
 */
export async function appendUpstreamJob(
  db: Db,
  jobId: string,
  index: number,
  upstreamJobId: string,
  fence?: Fence,
): Promise<boolean> {
  if (index === 0 && (await markSubmitted(db, jobId, upstreamJobId, fence))) return true;
  const job = await loadJob(db, jobId);
  if (index === 0) return job?.status === 'submitted' && upstreamIds(job)[0] === upstreamJobId;
  if (job?.status !== 'submitted') return false;
  const ids = upstreamIds(job);
  if (ids[index] === upstreamJobId) return true;
  if (ids.length !== index) return false;
  const result = await db
    .update(jobs)
    .set({ upstreamJobId: [...ids, upstreamJobId].join(',') })
    .where(
      and(
        eq(jobs.id, jobId),
        eq(jobs.status, 'submitted'),
        eq(jobs.upstreamJobId, job.upstreamJobId!),
        held(fence),
      ),
    )
    .returning({ id: jobs.id });
  if (result.length > 0) return true;
  // Lost the race to another write. If that was the same submit replayed elsewhere (same idempotency key, same upstream ID),
  // the segment is recorded: report success, or the caller would cancel a task the job needs.
  const after = await loadJob(db, jobId);
  return after?.status === 'submitted' && upstreamIds(after)[index] === upstreamJobId;
}

export interface StoredOutput {
  key: string;
  mediaType: string;
  /** The initial numbered video, retained across manual replacements and worker step cleanup. */
  originalKey?: string;
}

export async function markSucceeded(
  db: Db,
  jobId: string,
  outputs: StoredOutput[],
  fence?: Fence,
): Promise<boolean> {
  const result = await db
    .update(jobs)
    .set({ status: 'succeeded', outputsJson: JSON.stringify(outputs), finishedAt: Date.now() })
    .where(and(eq(jobs.id, jobId), inArray(jobs.status, ACTIVE), held(fence)))
    .returning({ id: jobs.id });
  return result.length > 0;
}

/**
 * Note on a delivered job that it needs a human look (error_message; error_code stays empty, so pages still show a plain success).
 * Only bookkeeping like recordUpstreamCost. Returns the job, or null if it isn't a success.
 */
export async function markForReview(
  db: Db,
  jobId: string,
  note: string,
  fence?: Fence,
): Promise<JobRow | null> {
  await db
    .update(jobs)
    .set({ errorMessage: `needs review: ${note}`.slice(0, 500) })
    .where(and(eq(jobs.id, jobId), eq(jobs.status, 'succeeded'), held(fence)));
  const job = await loadJob(db, jobId);
  return job?.status === 'succeeded' ? job : null;
}

/** Record the upstream charge of an ended job; only bookkeeping, it never touches state or credits, so a re-read simply overwrites it. */
export async function recordUpstreamCost(db: Db, jobId: string, usd: string): Promise<void> {
  await db.update(jobs).set({ upstreamCostUsd: usd }).where(eq(jobs.id, jobId));
}

/** Move an in-progress job to failed or canceled, then settle the refund. If the job already ended the state isn't changed, but settlement still runs. */
export async function markFailed(
  db: Db,
  jobId: string,
  status: 'failed' | 'canceled',
  code: string,
  message: string,
  fence?: Fence,
): Promise<JobRow | null> {
  await db
    .update(jobs)
    .set({ status, errorCode: code, errorMessage: message.slice(0, 500), finishedAt: Date.now() })
    .where(and(eq(jobs.id, jobId), inArray(jobs.status, ACTIVE), held(fence)));
  const job = await loadJob(db, jobId);
  if (job) await settleFailure(db, job);
  return job;
}

/**
 * User cancel: only while nothing has been submitted upstream, then settle the refund. A running upstream task bills whether or not
 * it is canceled, so refunding then would let a user loop submit → cancel for free renders; such a job keeps going and delivers.
 * The first submit moves the job out of queued with a conditional update too (markSubmitted), so exactly one of the two wins;
 * when the cancel wins, the runner cancels the task it just submitted. Returns the job as it is now.
 */
export async function cancelQueued(db: Db, jobId: string): Promise<JobRow | null> {
  await db
    .update(jobs)
    .set({
      status: 'canceled',
      errorCode: 'canceled',
      errorMessage: 'canceled by user',
      finishedAt: Date.now(),
    })
    .where(and(eq(jobs.id, jobId), eq(jobs.status, 'queued')));
  const job = await loadJob(db, jobId);
  if (job) await settleFailure(db, job);
  return job;
}

/**
 * Failed and canceled jobs: refund credits (idempotent). Failed guest jobs also return their quota (once); canceled ones don't, because the
 * upstream may already have charged us (a cancel just before the result lands), and returning it would let one guest loop create → cancel forever.
 * Succeeded jobs do nothing.
 */
export async function settleFailure(db: Db, job: JobRow): Promise<void> {
  if (job.status !== 'failed' && job.status !== 'canceled') return;
  if (job.costCredits > 0 && job.userId) {
    await refundSpend(db, {
      spendIdemKey: spendKey(job.id),
      idemKey: `refund:${spendKey(job.id)}`,
      ref: job.id,
    });
  }
  if (job.status === 'failed' && job.quotaJson && !job.quotaReleased) {
    // Setting the "returned" flag and the decrements share one transaction. The flag is set with a conditional update first: it locks the
    // job row, so a concurrent call waits, then finds the flag set and returns nothing; a partial failure rolls back both.
    const rules = JSON.parse(job.quotaJson) as QuotaRule[];
    await db.transaction(async (tx) => {
      const claimed = await tx
        .update(jobs)
        .set({ quotaReleased: true })
        .where(and(eq(jobs.id, job.id), eq(jobs.quotaReleased, false)))
        .returning({ id: jobs.id });
      if (claimed.length === 0) return;
      for (const rule of rules)
        await tx
          .update(quotaCounters)
          .set({ count: sql`greatest(${quotaCounters.count} - 1, 0)` })
          .where(and(eq(quotaCounters.key, rule.key), eq(quotaCounters.window, rule.window)));
    });
  }
}

/** After a guest signs in, move this device's guest jobs to the new account. */
export async function claimGuestJobs(db: Db, guestId: string, userId: string): Promise<void> {
  await db
    .update(jobs)
    .set({ userId })
    .where(and(eq(jobs.guestId, guestId), isNull(jobs.userId)));
}

/** Best-effort cancel of upstream tasks (prep placeholders skipped): a task left running keeps billing. */
export async function cancelAll(adapter: UpstreamAdapter, ids: readonly string[]) {
  await Promise.all(
    ids
      .filter((id) => !id.startsWith(SKIPPED_UPSTREAM))
      .map((id) => adapter.cancel(id).catch(() => undefined)),
  );
}
