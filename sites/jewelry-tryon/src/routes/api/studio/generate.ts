import { createFileRoute } from '@tanstack/react-router';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {
  bodyPrompt,
  imagePrompt,
  normCategory,
} from '~/lib/studio/categories.server';
import { compositeOnto, cutoutWhiteBg, demoSvg, rawRGBA } from '~/lib/studio/compose.server';
import { generateImage, imageConfigured, IMG_MODEL } from '~/lib/studio/imagegen.server';
import { llmConfigured, llmScenePack, LLM_COST_PER_CALL, LLM_MODEL } from '~/lib/studio/llm.server';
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
  visitorIdOf,
  writeJson,
  USAGE_FILE,
  VISITOR_FILE,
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
        const files = form.getAll('images').filter((v): v is File => v instanceof File);
        if (!files.length)
          return reply({ error: 'Upload at least 1 jewelry photo (max 5).' }, 400);
        if (files.length > MAX_FILES)
          return reply({ error: `Max ${MAX_FILES} photos per batch.` }, 400);

        const bufs: Array<{ buf: Buffer; mime: string; name: string }> = [];
        for (const f of files) {
          const mime = f.type || 'image/jpeg';
          if (!ALLOWED_MIME.has(mime))
            return reply({ error: 'Only PNG/JPG/WebP images allowed.' }, 400);
          const buf = Buffer.from(await f.arrayBuffer());
          if (buf.length > MAX_FILE_BYTES)
            return reply({ error: 'Each photo must be under 15MB.' }, 400);
          bufs.push({ buf, mime, name: f.name || 'upload' });
        }

        // quota: 3 free batches per visitor, no login
        const visitors = getVisitors();
        const used = visitors[visitorId] || 0;
        if (used >= FREE_PER_VISITOR)
          return reply(
            { error: `Free limit reached (${FREE_PER_VISITOR} batches per visitor).` },
            429,
          );

        // budget: estimate before running (image cost + one text-LLM call when configured)
        const usage = getUsage();
        const llmEst = llmConfigured() ? LLM_COST_PER_CALL : 0;
        const realPerFile = imageConfigured() ? REAL_IMAGE_KINDS.length : 0;
        const estCost = +(bufs.length * realPerFile * COST_PER_IMAGE + llmEst).toFixed(4);
        if (usage.totalCost + estCost > BUDGET_LIMIT)
          return reply(
            {
              error: `Budget cap exceeded: $${usage.totalCost.toFixed(2)} used of $${BUDGET_LIMIT}. Refusing new jobs.`,
            },
            402,
          );

        const batchId = randomUUID().slice(0, 8);
        const batchDir = path.join(RESULT_DIR, batchId);
        fs.mkdirSync(batchDir, { recursive: true });

        // text-LLM: 4 scene prompts + EN copy (best-effort; fallback keeps flow clickable)
        const pack = await llmScenePack(kind);
        const scenes = pack.scenes;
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
            { kind: 'source', label: 'Uploaded flat', url: `/api/studio/file/${batchId}/${base}-0-source.${ext}` },
          ];
          for (let k = 0; k < scenes.length; k++) {
            const s = scenes[k];
            if (!s) continue;
            const idx = k + 1;
            if (REAL_IMAGE_KINDS.includes(s.kind) && imageConfigured()) {
              try {
                let outBuf: Buffer;
                let meta: Record<string, unknown>;
                if (s.kind === 'use') {
                  // Product-preserving composite: cut out the upload, generate body+background ONLY, paste original pixels back.
                  const cut = cutoutWhiteBg(await rawRGBA(buf));
                  if (!cut || cut.removedRatio < 0.02)
                    throw new Error('cutout failed: background not separable');
                  const productPng = await sharp(
                    Buffer.from(cut.data),
                    { raw: { width: cut.width, height: cut.height, channels: 4 } },
                  )
                    .trim()
                    .png()
                    .toBuffer();
                  const body = await generateImage({
                    prompt: bodyPrompt(kind),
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
                  const out = await generateImage({
                    prompt: imagePrompt(s, kind),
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

        // record quota + cost
        visitors[visitorId] = used + 1;
        writeJson(VISITOR_FILE, visitors);
        usage.totalCost = +(usage.totalCost + estCost).toFixed(4);
        usage.calls += 1;
        writeJson(USAGE_FILE, usage);

        return reply({
          batchId,
          demo: !imageConfigured(),
          kind,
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
          quota: { used: used + 1, free: FREE_PER_VISITOR, left: Math.max(0, FREE_PER_VISITOR - used - 1) },
          budget: { totalCost: usage.totalCost, limit: BUDGET_LIMIT, estCostCharged: estCost },
          zipUrl: `/api/studio/download/${batchId}`,
        });
      },
    },
  },
});
