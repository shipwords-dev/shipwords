# Keys & access needed — Jewelry Try-On Studio

Nothing below goes into git. All values live in the server env
(`sites/jewelry-tryon/.env` on the VPS, or `~/.config/shipwords/jewelry-tryon.env`
for local dev). Ask the owner privately (chat), never in files or tickets.

## Already have ✅ / still needed ⬜

- [x] Domain purchased: `tryonstudio.online` (GoDaddy) — owner
- [ ] Cloudflare account access (to add the domain + read the 2 NS) — owner
      clicks; no secret needed from me unless owner wants me to operate.
- [ ] GoDaddy DNS change (Custom NS) — owner clicks.
- [ ] VPS: SSH host + user + key, Docker preinstalled or root to install — owner.
- [ ] Image key for live shots (`GPT_IMAGE_BASEURL` + `GPT_IMAGE_API_KEY`,
      model `gpt-image-2.5`, est. $0.08/output, $15 server cap) — owner buys,
      pastes privately. Without it the site runs in DEMO ($0) mode.
- [ ] Text-LLM key for scene copy (`OPENAI_BASE_URL` + `OPENAI_API_KEY`,
      default model `gpt-6-sol`, est. $0.01/batch) — optional; static fallback
      works without it.

## Explicitly NOT needed at launch

- Stripe / PayPal: unused (`billing.provider = waffo`). Leave their keys empty.
- Google OAuth, reCAPTCHA, R2, GA4/Rybbit: all optional at launch; the free
  studio flow (cookie quota + server budget cap) needs none of them.

## Needed only when the paid pack launches

- Waffo one-time pack (`studio-100`, $19 / 100 credits, webhook
  `/api/webhooks/waffo`; details in `docs/live/waffo-one-time.md`) — owner
  pastes privately, never in git: `WAFFO_MODE=test` first (sandbox, no real
  charge), then `prod`; `WAFFO_MERCHANT_ID`, `WAFFO_PRIVATE_KEY_BASE64`
  (`base64 -i key.pem | tr -d '\n'`), `WAFFO_STORE_ID`, `WAFFO_PRODUCT_ID`
  (verified TryOnStudio store + product). Checkout also needs customer sign-in
  (Cloudflare mail or Google OAuth; locally `MAIL_LOG=1` counts). Verify
  checkout → webhook → `paid` → +100 credits before switching to `prod`.
