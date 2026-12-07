# Jewelry Try-On Studio

- **Status**: In development (local run passed, launch pending)
- **Domain**: tryonstudio.online (purchased on GoDaddy; to be hosted on Cloudflare)
- **Target keyword**: jewelry try-on / product studio shots (one flat photo → 4 studio shots)
- **Competitors**: generic background-removal tools (they output cutouts, not styled 4-shot sets); FASHN-style try-on APIs (paid per call, no free batch flow)
- **Launch date**: —
- **Billing**: USD $19 one-time Waffo pack (`studio-100`, 100 image credits, no expiry). Checkout stays disabled (`503`) until `WAFFO_*` store creds and customer sign-in are both configured; `WAFFO_MODE=test` is sandbox.
- **Metrics**: GA4 —, Rybbit —, GSC — (to fill at launch)
- **Created**: 2026-12-07

## How this site differs from competitors

Port of the verified jewelry-tryon flow: 1 flat photo in → 4 shots out
(white-bg main, in-use composite with the original product pixels pasted back,
size compare, detail macro). In-use shot is product-preserving (cutout +
body-only gpt-image-2.5 generation + composite + pixel self-check), not a blind
re-render. Free: no sign-in, 3 batches per visitor, up to 5 photos per batch,
ZIP download, server-wide $15 budget cap. Demo composites ($0) until image keys
are set; failures fall back per-shot and are reported, never silent.

## Free trial and paid images

- The guest trial remains three batches per visitor. The paid pack includes 100 credits with four static images per uploaded product: white background, on-model, invisible mannequin and detail.
- The Waffo webhook path is `/api/webhooks/waffo`. Set only credentials belonging to the verified TryOnStudio store and to the configured `WAFFO_MODE`.
- Studio API: `src/routes/api/studio/{status,generate,download.$batchId,file.$batchId.$filename,__test_set_usage}`
  backed by `src/lib/studio/*.server.ts` (ported from `/Users/Zhuanz/jewelry-tryon`).
- Templates: 20 ready looks in `src/lib/studio/templates.ts` (client copy) +
  `templates.server.ts` (style suffixes); `?template=<id>` on generate, Recreate
  needs no prompt. Multi-piece: `combo=1` with 2+ photos adds one full-set look
  (same batch/quota, +1 body cost when live, $0 collage in DEMO).
- Quota/budget stores: JSON under `STUDIO_DATA_DIR` (single instance; use DB for multi-instance).

## Log

- 2026-12-07 Created from templates/ai-site; studio flow merged, payments off.
