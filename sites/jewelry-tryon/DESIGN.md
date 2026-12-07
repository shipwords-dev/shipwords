# Jewelry Try-On Studio design direction

The template looks like a generic AI prompt box. This site must feel like a
jewelry atelier workbench: warm, tactile, product-first.

- **Mood**: warm atelier — cream paper, ink text, brass accents. Quiet luxury, not neon SaaS.
- **Fonts**: Georgia/serif display for the H1 (already in styles via inherited stack — keep system serif for headings, system sans for UI).
- **Primary and accent colors**: paper `#faf8f4`, ink `#1c1a17`, muted `#6b6259`, line `#e8e0d4`, brass accent `#8a6d3b`. Reuse the template's CSS variables by remapping, do not introduce new hues.
- **Home page first-screen layout**: H1 + one-line promise, then the workbench card: upload → category chips → generate → ZIP/retry. Results grid directly below the form (4 shots per source, 4-column on desktop). Free-quota note where pricing would be.
- **Avoid**: purple gradients, generic "AI generator" wording, prompt textarea (the input is a photo, not text), pricing tables (no products at launch).
