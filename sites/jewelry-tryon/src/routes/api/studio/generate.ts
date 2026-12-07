import { createHmac, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { InsufficientCreditsError, spendCredits } from '@shipwords/core/credits/ledger';
import { createFileRoute } from '@tanstack/react-router';
import sharp from 'sharp';
import { core } from '~/core.server';
import { bodyPrompt, imagePrompt, normCategory, paidStudioScenes } from '~/lib/studio/categories.server';
import { compositeOnto, compositeSetOnto, cutoutWhiteBg, demoSetSvg, demoSvg, rawRGBA } from '~/lib/studio/compose.server';
import { generateImage, IMG_MODEL, imageConfigured } from '~/lib/studio/imagegen.server';
import { LLM_COST_PER_CALL, LLM_MODEL, llmConfigured, llmScenePack } from '~/lib/studio/llm.server';
import { normTemplate, templateStyle } from '~/lib/studio/templates.server';
import {
  BUDGET_LIMIT,
  COST_PER_IMAGE,
  FREE_PER_VISITOR,
  getUsage,
  getVisitors,
  MAX_FILE_BYTES,
  MAX_FILES,
  REAL_IMAGE_KINDS,
  RESULT_DIR,
  USAGE_FILE,
  VISITOR_FILE,
  visitorIdOf,
  writeJson,
} from '~/lib/studio/store.server';

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);

function extOf(mime: string): string {
  return mime.includes('png') ? 'png' : 'jpg';
}

export const Route = createFileRoute('/api/studio/generate')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { id: visitorId, fresh } = visitorIdOf(request);
        const reply = (data: unknown, status = 200) => {
          const res = Response.json(data, { status });
          if (fresh)
            res.headers.append(
              'Set-Cookie',
              `studio_visitor=${encodeURIComponent(visitorId)}; Path=/; Max-Age=31536000; SameSite=Lax`,
            );
          return res;
        };

        let form: FormData;
        try {
          form = await request.formData();
        } catch {
          return reply({ error: 'Could not read upload.' }, 400);
        }
        const kind = normCategory(form.get('kind'));
        const template = normTemplate(form.get('template'));
        const paid = form.get('billing') === 'credits';
        const files = form.getAll('images').filter((v): v is File => v instanceof File);
        const combo = form.get('combo') === '1' && files.length >= 2;
        if (!files.length) return reply({ error: 'Upload at least 1 jewelry photo (max 5).' }, 400);
        if (files.length > MAX_FILES) return reply({ error: `Max ${MAX_FILES} photos per batch.` }, 400);

        const bufs: Array<{ buf: Buffer; mime: string; name: string }> = [];
        for (const f of files) {
          let mime = f.type || 'image/jpeg';
          if (!ALLOWED_MIME.has(mime)) return reply({ error: 'Only PNG/JPG/WebP images allowed.' }, 400);
          const buf = Buffer.from(await f.arrayBuffer());
          if (buf.length > MAX_FILE_BYTES) return reply({ error: 'Each photo must be under 15MB.' }, 400);
          if (paid) {
            const dimensions = await sharp(buf, { limitInputPixels: 30_000_000 })
              .metadata()
              .catch(() => null);
            const actualMime = dimensions?.format ? `image/${dimensions.format}` : '';
            if (!dimensions?.width || !dimensions.height || !ALLOWED_MIME.has(actualMime)) {
              return reply(
                { error: 'One of the photos could not be decoded. Re-export it as JPG, PNG or WebP.' },
                400,
              );
            }
            mime = actualMime;
          }
          bufs.push({ buf, mime, name: f.name || 'upload' });
        }

        // quota: 3 free batches per visitor, no login
        const visitors = getVisitors();
        const used = visitors[visitorId] || 0;
        if (!paid && used >= FREE_PER_VISITOR)
          return reply({ error: `Free limit reached (${FREE_PER_VISITOR} batches per visitor).` }, 429);

        // budget: estimate before running (image cost + one text-LLM call when configured)
        const usage = getUsage();
        const llmEst = llmConfigured() ? LLM_COST_PER_CALL : 0;
        const paidScenes = paidStudioScenes(kind);
        const realPerFile = imageConfigured() ? (paid ? paidScenes.length : REAL_IMAGE_KINDS.length) : 0;
        // Quota unchanged: one batch = one free credit even with template/combo.
        // Combo adds at most one extra body generation on top of the per-photo cost.
        const comboEst = combo && imageConfigured() ? COST_PER_IMAGE : 0;
        const estCost = +(bufs.length * realPerFile * COST_PER_IMAGE + comboEst + llmEst).toFixed(4);
        if (!paid && usage.totalCost + estCost > BUDGET_LIMIT)
          return reply(
            {
              error: `Budget cap exceeded: $${usage.totalCost.toFixed(2)} used of $${BUDGET_LIMIT}. Refusing new jobs.`,
            },
            402,
          );

        let batchId = randomUUID().slice(0, 8);
        if (paid) {
          if (!imageConfigured())
            return reply({ error: 'Image generation is temporarily unavailable.' }, 503);
          const origin = request.headers.get('origin');
          if (!origin || origin !== (core.env.APP_URL ?? new URL(request.url).origin)) {
            return reply({ error: 'Use the studio to generate paid images.' }, 403);
          }
          const requestId = form.get('requestId');
          if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId)) {
            return reply({ error: 'The generation request is missing an ID.' }, 400);
          }
          const user = await core.getUser(request);
          if (!user) return reply({ error: 'Sign in to use your image credits.' }, 401);
          batchId = createHmac('sha256', core.env.BETTER_AUTH_SECRET)
            .update(`${user.id}:${requestId}`)
            .digest('hex')
            .slice(0, 32);
          try {
            const reserved = await spendCredits(core.db, {
              userId: user.id,
              amount: bufs.length * paidScenes.length,
              idemKey: `studio:spend:${batchId}`,
              ref: batchId,
            });
            if (!reserved.applied) {
              return reply(
                { error: 'This batch already started. Check your results before generating again.' },
                409,
              );
            }
          } catch (error) {
            if (error instanceof InsufficientCreditsError) {
              return reply({ error: `You need ${error.required} credits and have ${error.available}.` }, 402);
            }
            throw error;
          }
        }
        const batchDir = path.join(RESULT_DIR, batchId);
        fs.mkdirSync(batchDir, { recursive: true });

        // text-LLM: 4 scene prompts + EN copy (best-effort; fallback keeps flow clickable)
        const pack = await llmScenePack(kind);
        const scenes = paid ? paidScenes : pack.scenes;
        const items: unknown[] = [];
        const imageStats = { generated: 0, failed: 0, errors: [] as string[], warnings: [] as string[] };

        for (let i = 0; i < bufs.length; i++) {
          const item = bufs[i];
          if (!item) continue;
          const { buf, mime, name } = item;
          const ext = extOf(mime);
          const base = `item${i + 1}`;
          const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
          fs.writeFileSync(path.join(batchDir, `${base}-0-source.${ext}`), buf);

          const outputs: unknown[] = [
            {
              kind: 'source',
              label: 'Uploaded flat',
              url: `/api/studio/file/${batchId}/${base}-0-source.${ext}`,
            },
          ];
          for (let k = 0; k < scenes.length; k++) {
            const s = scenes[k];
            if (!s) continue;
            const idx = k + 1;
            if ((paid || REAL_IMAGE_KINDS.includes(s.kind)) && imageConfigured()) {
              try {
                let outBuf: Buffer;
                let meta: Record<string, unknown>;
                if (s.kind === 'use') {
                  // Product-preserving composite: cut out the upload, generate body+background ONLY, paste original pixels back.
                  // Template adds a style suffix only (no extra cost, same quota).
                  const style = templateStyle(template);
                  const cut = cutoutWhiteBg(await rawRGBA(buf));
                  if (!cut || cut.removedRatio < 0.02)
                    throw new Error('cutout failed: background not separable');
                  const productPng = await sharp(Buffer.from(cut.data), {
                    raw: { width: cut.width, height: cut.height, channels: 4 },
                  })
                    .trim()
                    .png()
                    .toBuffer();
                  const body = await generateImage({
                    prompt: `${bodyPrompt(kind)} Style: ${style.body}.`,
                    reference: { buf, mime },
                  });
                  const comp = await compositeOnto(body.buf, productPng, kind, 1024);
                  if (comp.check.warning)
                    imageStats.warnings.push(
                      `${base}/${s.kind}: pixel diff ${comp.check.meanDiff} > ${comp.check.threshold}`,
                    );
                  outBuf = comp.buffer;
                  meta = {
                    model: body.model,
                    composite: true,
                    cutoutRemoved: +cut.removedRatio.toFixed(3),
                    check: comp.check,
                  };
                } else {
                  const style = template ? ` Style: ${templateStyle(template).scene}.` : '';
                  const out = await generateImage({
                    prompt: `${imagePrompt(s, kind)}${style}`,
                    reference: { buf, mime },
                  });
                  outBuf = out.buf;
                  meta = { model: out.model, composite: false };
                }
                const fname = `${base}-${idx}-${s.kind}.png`;
                fs.writeFileSync(path.join(batchDir, fname), outBuf);
                outputs.push({
                  kind: s.kind,
                  label: s.title,
                  url: `/api/studio/file/${batchId}/${fname}`,
                  generated: true,
                  ...meta,
                  error: null,
                });
                imageStats.generated++;
                continue;
              } catch (e) {
                imageStats.failed++;
                imageStats.errors.push(`${base}/${s.kind}: ${String((e as Error).message || e)}`);
              }
            }
            if (paid) continue;
            const fname = `${base}-${idx}-${s.kind}.svg`;
            fs.writeFileSync(
              path.join(batchDir, fname),
              demoSvg({ title: s.title, sub: s.sub, imgDataUrl: dataUrl, kind: s.kind, category: kind }),
            );
            outputs.push({
              kind: s.kind,
              label: s.title,
              url: `/api/studio/file/${batchId}/${fname}`,
              generated: false,
              error: imageStats.errors.length ? 'image API failed — demo fallback' : null,
            });
          }
          items.push({ source: i + 1, fileName: name, outputs });
        }

        // Multi-piece full set: one extra look with every upload worn together
        // (one hand / one neck). Same batch, same quota; at most one extra
        // body generation. DEMO ($0) renders a collage SVG instead.
        let comboInfo: { requested: boolean; rendered: boolean; error?: string } = {
          requested: combo,
          rendered: false,
        };
        if (combo) {
          try {
            const style = templateStyle(template);
            if (imageConfigured()) {
              const layers: Array<{ png: Buffer; category: typeof kind }> = [];
              for (const entry of bufs) {
                const cut = cutoutWhiteBg(await rawRGBA(entry.buf));
                const png = cut
                  ? await sharp(Buffer.from(cut.data), {
                      raw: { width: cut.width, height: cut.height, channels: 4 },
                    })
                      .trim()
                      .png()
                      .toBuffer()
                  : await sharp(entry.buf).trim().png().toBuffer();
                layers.push({ png, category: kind });
              }
              const ref0 = bufs[0];
              if (!ref0) throw new Error('no reference for combo body');
              const body = await generateImage({
                prompt: `${bodyPrompt(kind)} Style: ${style.body}. Framed wide enough for ${bufs.length} pieces worn together.`,
                reference: { buf: ref0.buf, mime: ref0.mime },
              });
              const set = await compositeSetOnto(
                body.buf,
                layers,
                1024,
              );
              const fname = 'set-1-combo.png';
              fs.writeFileSync(path.join(batchDir, fname), set.buffer);
              items.push({
                source: 0,
                fileName: `Full set · ${bufs.length} pieces`,
                outputs: [
                  {
                    kind: 'combo',
                    label: 'Full set · worn together',
                    url: `/api/studio/file/${batchId}/${fname}`,
                    generated: true,
                    composite: true,
                    model: body.model,
                    error: null,
                  },
                ],
              });
              imageStats.generated++;
              comboInfo = { requested: true, rendered: true };
            } else {
              if (paid) throw new Error('combo needs the image API in paid mode');
              const imgs = bufs.map(
                (entry) => `data:${entry.mime};base64,${entry.buf.toString('base64')}`,
              );
              const fname = 'set-1-combo.svg';
              fs.writeFileSync(
                path.join(batchDir, fname),
                demoSetSvg({ imgs, count: bufs.length }),
              );
              items.push({
                source: 0,
                fileName: `Full set · ${bufs.length} pieces`,
                outputs: [
                  {
                    kind: 'combo',
                    label: 'Full set · worn together',
                    url: `/api/studio/file/${batchId}/${fname}`,
                    generated: false,
                    error: null,
                  },
                ],
              });
              comboInfo = { requested: true, rendered: true };
            }
          } catch (e) {
            comboInfo = { requested: true, rendered: false, error: String((e as Error).message || e) };
            imageStats.errors.push(`set/combo: ${String((e as Error).message || e)}`);
          }
        }

        // record quota + cost
        const usedAfter = paid ? used : used + 1;
        if (!paid) {
          const latestVisitors = getVisitors();
          latestVisitors[visitorId] = (latestVisitors[visitorId] ?? 0) + 1;
          writeJson(VISITOR_FILE, latestVisitors);
          const latestUsage = getUsage();
          usage.totalCost = +(latestUsage.totalCost + estCost).toFixed(4);
          usage.calls = latestUsage.calls + 1;
          writeJson(USAGE_FILE, usage);
        }

        return reply({
          batchId,
          paid,
          demo: !imageConfigured(),
          kind,
          template,
          combo: comboInfo,
          items,
          writing: {
            llm: pack.llm,
            model: pack.llm ? pack.model || LLM_MODEL : null,
            copy: pack.copy,
            scenes: scenes.map((s) => ({ kind: s.kind, title: s.title, prompt: s.prompt })),
            error: pack.llmError || null,
          },
          images: {
            configured: imageConfigured(),
            model: imageConfigured() ? IMG_MODEL : null,
            realKinds: REAL_IMAGE_KINDS,
            generated: imageStats.generated,
            failed: imageStats.failed,
            errors: imageStats.errors,
            warnings: imageStats.warnings,
          },
          quota: { used: usedAfter, free: FREE_PER_VISITOR, left: Math.max(0, FREE_PER_VISITOR - usedAfter) },
          budget: { totalCost: usage.totalCost, limit: BUDGET_LIMIT, estCostCharged: estCost },
          zipUrl: `/api/studio/download/${batchId}`,
        });
      },
    },
  },
});
