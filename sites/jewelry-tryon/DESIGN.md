# Jewelry Try-On Studio design direction

Warm paper editorial for Etsy sellers — verified against the approved
screenshots (`after-desktop` / `after-mobile`): one-sentence hero, real
before→after proof, 3 steps, free allowance, fidelity-first FAQ.

- **Mood**: warm paper, not SaaS. Cream `#faf8f4`, ink `#1c1a17`, muted
  `#6b6259`, hairline `#e8e0d4`, brass `#8a6d3b` / `#6f5629`. Reuse the
  template CSS variables by remapping; no new hues, no gradients.
- **Fonts**: Georgia/serif display for H1/H2 (italic brass accent inside the
  H1), system sans for UI. Uppercase kickers with wide tracking.
- **Home layout** (single column, max ~64rem, top to bottom):
  1. Page-local studio strip: brand mark, LIVE/DEMO badge, "Free left n/m"
     pill, "Start free →" CTA to `#tool`.
  2. Hero: eyebrow "Made for Etsy sellers", H1 "Turn 1 flat photo into
     *4 Etsy-ready shots*.", one-sentence lede, two CTAs (free / see
     before→after), 4-item trust row with ✓.
  3. Before → after (`#compare`): gray phone snap (before) vs 2×2 grid of
     the 4 real studio frames (after), each labeled; proportion-promise note
     below (original pixels composited, pixel self-check, ruler is relative).
  4. What you get: 4 cards, one job each (white-bg / on-hand / size / macro).
  5. How it works: 3 numbered steps, ~30 seconds.
  6. Tool (`#tool`): upload (max 5) → category chips → Generate 4 shots,
     sample (no upload), ZIP of last batch, retry last batch, error box,
     live quota/budget note. Results render below with per-shot labels.
  7. Free allowance: 3 / 5+4 / ZIP stat cards + shared-budget note.
  8. FAQ (`#faq`): 6 items, first open — scale fidelity, commercial use,
     input photo, redesign, after-free, download.
  9. Pricing (`#pricing`): single image-pack beside the free-trial copy.
- **Proof assets**: `public/demo/` (before.jpg, after-white.svg,
  after-use.png, after-scale.svg, after-detail.svg) — real outputs of the
  verified prototype flow, used for both the compare grid and the 4 cards.
- **Avoid**: purple gradients, generic "AI generator" wording, prompt
  textarea (the input is a photo, not text), multi-tier pricing tables,
  touching the flow APIs or quota constants for styling reasons.
