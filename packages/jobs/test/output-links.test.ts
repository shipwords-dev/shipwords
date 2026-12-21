import { user } from '@shipwords/core/db/schema';
import type { Core } from '@shipwords/core/server';
import type { SiteConfig } from '@shipwords/core/site';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { replaceJobOutput } from '../src/admin';
import { createJobs } from '../src/handlers';
import { loadJob } from '../src/lifecycle';
import type { ModelDefinition } from '../src/models';
import { runnerDeps } from '../src/runtime';
import { jobRuns, jobSteps, jobs } from '../src/schema';
import { memoryStore } from '../src/store';
import { db } from './db';

const site = { id: 'demo', name: 'Demo', url: 'https://demo.example', defaultLocale: 'en' } as SiteConfig;
const models: ModelDefinition[] = [
  {
    id: 'clip',
    name: 'Clip',
    upstream: 'yir',
    upstreamModel: 'demo/edit',
    kind: 'video',
    credits: 10,
    guest: false,
    timeoutMinutes: 10,
    maxReferences: 0,
    allowedParameters: [],
    effect: {
      slots: [],
      segments: [],
      compose: {
        audio: 'assets/song.mp3',
        audioStart: 0,
        audioDuration: 6,
        width: 720,
        height: 1280,
        fps: 24,
        stableLinks: true,
      },
    },
  },
];

async function fixture(start = 1, durable = true) {
  const store = memoryStore();
  const userId = crypto.randomUUID();
  const id = `job_${userId.replaceAll('-', '')}`;
  const dir = `jobs/${id}/`;
  const outputs = [start, start + 1].map((n) => ({ key: `${dir}${n}.mp4`, mediaType: 'video/mp4' }));
  await db.insert(user).values({ id: userId, name: 'Customer', email: `${userId}@example.com` });
  await db.insert(jobs).values({
    id,
    userId,
    modelId: 'clip',
    kind: 'video',
    prompt: '',
    upstream: 'yir',
    status: 'succeeded',
    inputJson: JSON.stringify({
      parts: [{ kind: 'image' }, ...Array.from({ length: durable ? 1 : start }, () => ({ id: 'clip' }))],
    }),
    outputsJson: JSON.stringify(outputs),
  });
  if (durable) {
    await db.insert(jobRuns).values({ id, status: 'done' });
    await db
      .insert(jobSteps)
      .values({ runId: id, name: 'compose', result: { v: outputs }, doneAt: Date.now() });
  }
  for (const [i, o] of outputs.entries())
    await store.put(o.key, new Uint8Array([1, i]), { contentType: o.mediaType });
  const core = { db, site, getUser: async () => ({ id: userId }), env: {} } as unknown as Core;
  const api = createJobs(core, models, { store });
  const get = (name: string, init?: RequestInit) =>
    api.file(new Request(`${site.url}/files/${dir}${name}`, init), dir + name);
  const redo = (index: number, now: number) =>
    replaceJobOutput(
      { db, store },
      {
        jobId: id,
        index,
        now,
        body: new Uint8Array([now, index, 42]),
        extension: '.mp4',
        apply: true,
      },
    );
  return { store, api, id, dir, get, redo, core };
}

describe('replaceable composed outputs', () => {
  it.each([
    [1, true],
    [4, true],
    [4, false],
    [1, false],
  ] as const)('tracks both indices through multiple redos (start %i, durable %s)', async (start, durable) => {
    const { get, redo, api, id, dir } = await fixture(start, durable);
    const song = `${start}.mp4`,
      silent = `${start + 1}.mp4`;
    const read = async (name: string, expected: number[]) => {
      const r = await get(name);
      expect(r.status).toBe(200);
      expect(r.headers.get('cache-control')).toBe('no-store');
      expect([...new Uint8Array(await r.arrayBuffer())]).toEqual(expected);
    };
    await read('latest-0.mp4', [1, 0]);
    await read(song, [1, 0]);
    await redo(0, 2);
    await read(song, [2, 0, 42]);
    await read(silent, [1, 1]);
    await redo(1, 3);
    await redo(0, 4);
    await redo(1, 5);
    for (const name of [song, 'latest-0.mp4', '0-r2.mp4', '0-r4.mp4']) await read(name, [4, 0, 42]);
    for (const name of [silent, 'latest-1.mp4', '1-r3.mp4', '1-r5.mp4']) await read(name, [5, 1, 42]);
    const page = await api.get(new Request(site.url), id);
    expect(await page.json()).toMatchObject({
      job: { outputs: [0, 1].map((i) => ({ url: `${site.url}/files/${dir}latest-${i}.mp4` })) },
    });
    const part = await get(song, { headers: { range: 'bytes=1-2' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 1-2/3');
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([0, 42]);
    const head = await get('latest-1.mp4', { method: 'HEAD' });
    expect(head.headers.get('content-length')).toBe('3');
    expect(head.body).toBeNull();
    expect((await get('latest-0.mp4', { headers: { range: 'bytes=4-' } })).status).toBe(416);
  });

  it.each(['saved', 'legacy step', 'legacy store'])(
    'keeps multiple files per segment distinct after step cleanup (%s)',
    async (mode) => {
      // One video segment produced two files before the composer wrote files 2 and 3.
      const { id, store, dir, get, redo } = await fixture(2);
      await store.put(`${dir}1.mp4`, 'private', { contentType: 'video/mp4' });
      if (mode !== 'legacy step') await db.delete(jobSteps).where(eq(jobSteps.runId, id));
      const bytes = async (key: string) => {
        const response = await get(key);
        expect(response.status).toBe(200);
        return [...new Uint8Array(await response.arrayBuffer())];
      };
      expect(await bytes('latest-0.mp4')).toEqual([1, 0]);
      expect(await bytes('latest-1.mp4')).toEqual([1, 1]);
      await redo(0, 7);
      await redo(1, 8);
      await redo(0, 9);
      const old = [
        { key: `${dir}0-r9.mp4`, mediaType: 'video/mp4' },
        { key: `${dir}1-r8.mp4`, mediaType: 'video/mp4' },
      ];
      if (mode !== 'saved')
        await db
          .update(jobs)
          .set({ outputsJson: JSON.stringify(old) })
          .where(eq(jobs.id, id));
      else
        expect(JSON.parse((await loadJob(db, id))!.outputsJson!)).toEqual(
          old.map((o, i) => ({ ...o, originalKey: `${dir}${i + 2}.mp4` })),
        );
      expect((await get('1.mp4')).status).toBe(404);
      expect(await bytes('2.mp4')).toEqual([9, 0, 42]);
      expect(await bytes('3.mp4')).toEqual([8, 1, 42]);
      expect(await bytes('latest-0.mp4')).toEqual([9, 0, 42]);
      expect(await bytes('latest-1.mp4')).toEqual([8, 1, 42]);
    },
  );

  it('makes both user and review email links follow the replaced song', async () => {
    const { id, dir, store, get, redo } = await fixture();
    const mail: string[] = [];
    const deps = runnerDeps(
      {
        DATABASE_URL: '',
        YIR_API_KEY: '',
        EMAIL_FROM: 'sender@example.com',
        REVIEW_EMAIL: 'review@example.com',
      },
      db,
      models,
      site,
      {
        store,
        mailer: {
          async send(msg) {
            mail.push(msg.text);
          },
        },
      },
    );
    const job = (await loadJob(db, id))!;
    await deps.notify!(job);
    await deps.review!(job, ['check']);
    expect(mail).toHaveLength(2);
    await redo(0, 9);
    for (const body of mail) {
      expect(body).toContain(`${site.url}/files/${dir}latest-0.mp4`);
      expect(body).not.toContain(`${dir}1.mp4`);
    }
    expect([...new Uint8Array(await (await get('latest-0.mp4')).arrayBuffer())]).toEqual([9, 0, 42]);
  });

  it('denies intermediate, nonexistent, private, cross-job and unpaid outputs, and is opt-in', async () => {
    const { store, dir, id, core, get } = await fixture();
    for (const name of [
      '0.mp4',
      'latest-2.mp4',
      'kept/uploads/up_a.jpg',
      'repair-a-1.mp4',
      '3.mp4',
      'latest-0.mp4',
    ]) {
      await store.put(dir + name, 'private', { contentType: 'video/mp4' });
      if (name !== 'latest-0.mp4') expect((await get(name)).status).toBe(404);
    }
    const plain = createJobs(core, [], { store });
    expect((await plain.file(new Request(site.url), `${dir}latest-0.mp4`)).status).toBe(404);
    expect((await get('0-r999.mp4')).status).toBe(404);
    for (const status of ['submitted', 'failed', 'canceled', 'queued'] as const) {
      await db.update(jobs).set({ status }).where(eq(jobs.id, id));
      for (const name of ['latest-0.mp4', '1.mp4']) expect((await get(name)).status).toBe(404);
    }
    for (const key of [
      'jobs/job_x/1.mp4',
      `${dir}kept/1.mp4`,
      `${dir}repair-a-1.mp4`,
      `${dir}1-r3.mp4`,
      `${dir}0.mp4`,
      `${dir}2.mp4`,
      `${dir}3.mp4`,
    ]) {
      await store.put(key, 'private', { contentType: 'video/mp4' });
      await db
        .update(jobs)
        .set({
          status: 'succeeded',
          outputsJson: JSON.stringify([
            { key, mediaType: 'video/mp4' },
            { key: `${dir}2.mp4`, mediaType: 'video/mp4' },
          ]),
        })
        .where(eq(jobs.id, id));
      expect((await get('latest-0.mp4')).status).toBe(404);
    }
  });
});
