# Launch checklist — Jewelry Try-On Studio (tryonstudio.online)

Verified locally 2026-12-07: `pnpm check` passed, `docker compose build` produced
`jewelry-tryon-site:latest` (688 MB), production image booted with its own Postgres,
migrations applied, `/healthz` ok, full studio flow green in the container
(upload → 5 outputs, ZIP, quota 429 on 4th batch, budget 402 over cap).

No Stripe at launch: `site.config.ts` has `products: []`, signup bonus 0, free
guest quota only. Without products no checkout session can start; the Stripe
provider code is inert scaffolding with dummy test placeholders. Effect: nobody
can pay, nobody is charged, failed batches cost nothing. Paid packs = add products
+ real keys + re-verify the money path before launch.

## 1. Domain (GoDaddy → Cloudflare) — owner does this in browser

- [ ] Cloudflare → Add domain `tryonstudio.online` (Free) → note the 2 nameservers.
- [ ] GoDaddy → domain → Nameservers → Custom → paste the 2 Cloudflare NS → save.
- [ ] Cloudflare → Check nameservers → status Active (minutes to hours; NXDOMAIN
      before that is the registry syncing, not an error).

## 2. VPS — one Linux machine with Docker + Compose

Install / prepare on the machine:
- [ ] Docker Engine 24+ and `docker compose` plugin.
- [ ] This repo checked out on `main` (this branch merged), built on the machine:
      `cd sites/jewelry-tryon && docker compose build`.
- [ ] Reverse proxy on the machine: `tryonstudio.online` → `127.0.0.1:3000`
      (Caddy/Nginx). Firewall the proxy's public ports to Cloudflare IP ranges
      only (`https://www.cloudflare.com/ips/`); guest quota trusts
      `cf-connecting-ip`.

## 3. Cloudflare records (after NS Active + VPS ready)

- [ ] DNS: `A tryonstudio.online → <VPS IP>`, Proxied (orange cloud).
- [ ] DNS: `A www → <same>` if www is used (else redirect www → apex).
- [ ] SSL/TLS mode: Full (strict) once the proxy serves HTTPS.
- [ ] Email Routing: forward `support@tryonstudio.online` → owner inbox; add the
      sending DNS records Email Sending asks for (only needed if sign-in mail
      is turned on later; the free studio sends no mail).
- [ ] R2 (optional at launch): bucket `jewelry-tryon-outputs` + API token
      (object read/write). Without it, files live on the `files` Docker volume
      (`STUDIO_DATA_DIR`/`STORAGE_DIR`), which is fine for one machine.

## 4. Server env (`sites/jewelry-tryon/.env` on the VPS, never in git)

Copy from `.env.example`, chmod 600, fill (see KEYS-NEEDED.md for who provides what):
- [ ] `APP_URL=https://tryonstudio.online`
- [ ] `POSTGRES_PASSWORD=<strong random>` (or `SITE_DATABASE_URL` on shared PG)
- [ ] `BETTER_AUTH_SECRET` + `GUEST_COOKIE_SECRET` (32 random bytes each, unique)
- [ ] Image keys for live shots (else DEMO $0 mode): `GPT_IMAGE_BASEURL`,
      `GPT_IMAGE_API_KEY` (model `gpt-image-2.5`); optional text LLM
      `OPENAI_BASE_URL`/`OPENAI_API_KEY` for scene copy.
- [ ] Remove `UPSTREAM_MOCK`; keep `MAIL_LOG=1` only if mail creds are absent.

## 5. Deploy (from main, on the VPS)

```bash
git pull
cd sites/jewelry-tryon
docker compose build
docker compose run --rm site node migrate.mjs
docker compose up -d
docker compose logs -f site   # watch the job worker pick up
```

## 6. Post-deploy verification

- [ ] `https://tryonstudio.online/healthz` → `ok`.
- [ ] `https://tryonstudio.online/api/studio/status` → quota/budget JSON.
- [ ] One real batch in browser: upload → 4 shots → ZIP downloads.
- [ ] `robots.txt`, `sitemap.xml`, `llms.xml` load; title/canonical correct.
- [ ] favicon.ico + apple-touch-icon present (template ships SVG only — add before
      launch per site-launch.md §7).
- [ ] Look at the first 5 finished live batches as a customer would
      (product recognizable in the in-use shot), per AGENTS.md release gate.
