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

- Stripe / PayPal: no products, no checkout. Dummy test placeholders only.
  Real payment keys are required only if paid packs launch later.
- Google OAuth, reCAPTCHA, R2, GA4/Rybbit: all optional at launch; the free
  studio flow (cookie quota + server budget cap) needs none of them.
