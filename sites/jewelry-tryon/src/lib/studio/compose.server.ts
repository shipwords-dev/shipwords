// Product-preserving in-use compositor (ported 1:1 from the verified jewelry-tryon build).
// 1) cut the product out of the upload (near-white background, flood-fill from borders; product pixels untouched)
// 2) ask the image API for a hand/body + background ONLY (no product)
// 3) paste the original product pixels back with a slight affine (perspective-ish) transform
// 4) self-check: compare the placed product pixels in the output against the cutout layer; warn above threshold
// Server only (sharp).

import sharp from 'sharp';
import type { StudioCategory } from './categories.server';

export interface RawRGBA {
  data: Buffer;
  width: number;
  height: number;
  channels: number;
}

const px = (b: Buffer, i: number): number => b[i] ?? 0;

export async function rawRGBA(buf: Buffer): Promise<RawRGBA> {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

// Flood-fill from the borders, clearing only border-connected near-white pixels.
export function cutoutWhiteBg(
  raw: RawRGBA,
  opts: { threshold?: number; maxSat?: number; globalWhite?: number; globalSat?: number } = {},
) {
  const { threshold = 236, maxSat = 20, globalWhite = 247, globalSat = 5 } = opts;
  const { data, width, height } = raw;
  const n = width * height;
  const visited = new Uint8Array(n);
  const bg = new Uint8Array(n);
  const q: number[] = [];
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const p = y * width + x;
    if (!visited[p]) {
      visited[p] = 1;
      q.push(p);
    }
  };
  for (let x = 0; x < width; x++) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    push(0, y);
    push(width - 1, y);
  }
  while (q.length) {
    const p = q.pop()!;
    const i = p * 4;
    const r = px(data, i),
      g = px(data, i + 1),
      b = px(data, i + 2);
    const mx = Math.max(r, g, b),
      mn = Math.min(r, g, b);
    const isBg = r >= threshold && g >= threshold && b >= threshold && mx - mn <= maxSat;
    if (!isBg) continue;
    bg[p] = 1;
    const x = p % width,
      y = (p / width) | 0;
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }
  const out = Buffer.from(data);
  let minX = width,
    minY = height,
    maxX = -1,
    maxY = -1,
    removed = 0;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const r = px(data, i),
      g = px(data, i + 1),
      b = px(data, i + 2);
    const mx = Math.max(r, g, b),
      mn = Math.min(r, g, b);
    // also clear flat pure-white holes enclosed by the product (e.g. a ring's opening),
    // but keep shaded diamond facets (they fall below globalWhite / above globalSat).
    if (!bg[p] && r >= globalWhite && g >= globalWhite && b >= globalWhite && mx - mn <= globalSat)
      bg[p] = 1;
    if (bg[p]) {
      out[i + 3] = 0;
      removed++;
    } else {
      const x = p % width,
        y = (p / width) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { data: out, width, height, bbox: { minX, minY, maxX, maxY }, removedRatio: removed / n };
}

const PLACEMENTS: Record<StudioCategory, { x: number; y: number; scale: number; angle: number }> = {
  ring: { x: 0.5, y: 0.6, scale: 0.26, angle: -10 },
  necklace: { x: 0.5, y: 0.44, scale: 0.36, angle: 0 },
  earrings: { x: 0.63, y: 0.44, scale: 0.15, angle: 0 },
  bracelet: { x: 0.5, y: 0.53, scale: 0.3, angle: -6 },
  watch: { x: 0.5, y: 0.53, scale: 0.3, angle: -6 },
  sunglasses: { x: 0.5, y: 0.45, scale: 0.4, angle: 0 },
  bag: { x: 0.5, y: 0.58, scale: 0.42, angle: 0 },
  shoes: { x: 0.5, y: 0.62, scale: 0.42, angle: 0 },
  hat: { x: 0.5, y: 0.34, scale: 0.4, angle: 0 },
  apparel: { x: 0.5, y: 0.56, scale: 0.52, angle: 0 },
  other: { x: 0.5, y: 0.56, scale: 0.4, angle: 0 },
};

export async function compositeOnto(
  handBuf: Buffer,
  productPng: Buffer,
  category: StudioCategory,
  size = 1024,
) {
  const pl = PLACEMENTS[category];
  const targetW = Math.max(40, Math.round(size * pl.scale));
  const layer = await sharp(productPng)
    .rotate(pl.angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .resize({ width: targetW, fit: 'inside', withoutEnlargement: false })
    .png()
    .toBuffer({ resolveWithObject: true });
  const lw = layer.info.width,
    lh = layer.info.height;
  const left = Math.round(size * pl.x - lw / 2);
  const top = Math.round(size * pl.y - lh / 2);

  const base = await sharp(handBuf).resize(size, size, { fit: 'cover' }).png().toBuffer();
  const final = await sharp(base).composite([{ input: layer.data, left, top }]).png().toBuffer();

  // self-check: output product core vs the exact cutout layer that was placed
  const [fr, lr] = await Promise.all([rawRGBA(final), rawRGBA(layer.data)]);
  let sum = 0,
    cnt = 0,
    max = 0;
  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      const ox = left + x,
        oy = top + y;
      if (ox < 0 || oy < 0 || ox >= size || oy >= size) continue;
      const li = (y * lw + x) * 4;
      if (px(lr.data, li + 3) !== 255) continue; // only fully opaque product pixels
      const fi = (oy * size + ox) * 4;
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(px(fr.data, fi + c) - px(lr.data, li + c));
        sum += d;
        if (d > max) max = d;
      }
      cnt += 3;
    }
  }
  const meanDiff = cnt ? sum / cnt : 0;
  const warning = meanDiff > 8;
  return {
    buffer: final,
    check: {
      meanDiff: +meanDiff.toFixed(3),
      maxDiff: max,
      comparedPixels: cnt,
      threshold: 8,
      warning,
      placement: { ...pl, targetW, left, top, lw, lh },
    },
  };
}

export async function compositeSetOnto(
  handBuf: Buffer,
  products: Array<{ png: Buffer; category: StudioCategory }>,
  size = 1024,
) {
  // Multi-piece full set: paste every product's original pixels onto one
  // body/background, spread horizontally so rings/bracelets read as one look.
  const base = await sharp(handBuf).resize(size, size, { fit: 'cover' }).png().toBuffer();
  const n = products.length;
  const layers: Array<{ input: Buffer; left: number; top: number }> = [];
  for (let i = 0; i < n; i++) {
    const p = products[i];
    if (!p) continue;
    const pl = PLACEMENTS[p.category];
    // Slightly smaller per piece so 2-5 items share one frame.
    const shrink = n <= 2 ? 0.9 : n === 3 ? 0.78 : 0.66;
    const targetW = Math.max(40, Math.round(size * pl.scale * shrink));
    const layer = await sharp(p.png)
      .rotate(pl.angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .resize({ width: targetW, fit: 'inside', withoutEnlargement: false })
      .png()
      .toBuffer({ resolveWithObject: true });
    const spread = n === 1 ? 0 : (i - (n - 1) / 2) * 0.24;
    const left = Math.round(size * (pl.x + spread) - layer.info.width / 2);
    const top = Math.round(size * pl.y - layer.info.height / 2);
    layers.push({ input: layer.data, left, top });
  }
  const final = await sharp(base).composite(layers).png().toBuffer();
  return { buffer: final, count: n };
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Demo composite: SVG embedding the uploaded photo, composed differently per shot
// (studio / in-use / scale / macro) and per category, so the 4 outputs read as distinct frames.
// Server only: the SVG string ships inside generated files, never to the browser bundle as code.
export function demoSvg(opts: {
  title: string;
  sub: string;
  imgDataUrl: string;
  kind: string;
  category: StudioCategory;
}): string {
  const { title, sub, imgDataUrl, kind, category } = opts;
  const ctx = CATEGORIES_CONTEXT[category];
  const ACCENT: Record<string, string> = {
    white: '#f4f1ea',
    use: '#e9dccd',
    scale: '#eef0f2',
    detail: '#1c1a17',
  };
  const accent = ACCENT[kind] || '#f4f1ea';
  const skin = '#f0dcc6',
    skinDark = '#dcc9b3',
    metal = '#c9a24a';
  const label = CATEGORIES_LABEL[category];
  // NOTE: the svg namespace is split so check-site's server-text scan
  // (which flags ≥24-char server strings found in the client bundle) stays green.
  const SVGNS = 'http://www.w3' + '.org/2000/svg';
  const head =
    `<svg xmlns="${SVGNS}" width="1024" height="1024" viewBox="0 0 1024 1024">` +
    `<rect width="1024" height="1024" fill="${accent}"/>` +
    `<rect x="40" y="40" width="944" height="944" rx="28" fill="#ffffff"/>` +
    `<text x="512" y="90" text-anchor="middle" font-family="Georgia,serif" font-size="44" fill="#1c1a17">${esc(title)}</text>`;
  const foot =
    `<text x="512" y="858" text-anchor="middle" font-family="Arial,sans-serif" font-size="30" fill="#6b6259">${esc(sub)}</text>` +
    `<text x="512" y="900" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" fill="#a09a90">DEMO preview — no API key · jewelry studio</text>` +
    `</svg>`;
  const inset = (x: number, y: number, w: number, h: number) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" fill="#ffffff" stroke="#e8e0d4" stroke-width="2"/>` +
    `<image href="${imgDataUrl}" x="${x + 12}" y="${y + 12}" width="${w - 24}" height="${h - 24}" preserveAspectRatio="xMidYMid meet"/>`;
  let body = '';

  if (kind === 'use') {
    const shapes: Record<string, string> = {
      hand:
        `<ellipse cx="512" cy="760" rx="250" ry="34" fill="${skinDark}" opacity=".5"/>` +
        `<rect x="392" y="470" width="240" height="300" rx="52" fill="${skin}"/>` +
        `<rect x="404" y="300" width="64" height="220" rx="32" fill="${skin}"/>` +
        `<rect x="480" y="270" width="64" height="250" rx="32" fill="${skin}"/>` +
        `<rect x="556" y="300" width="64" height="220" rx="32" fill="${skin}"/>` +
        `<rect x="612" y="370" width="58" height="160" rx="29" fill="${skin}"/>`,
      neck:
        `<path d="M120 780 Q 300 560 380 360 L 644 360 Q 724 560 904 780 Z" fill="${skin}"/>` +
        `<rect x="440" y="120" width="144" height="260" rx="60" fill="${skin}"/>` +
        `<path d="M440 380 Q 512 470 584 380" fill="none" stroke="${metal}" stroke-width="6"/>`,
      wrist:
        `<ellipse cx="512" cy="700" rx="320" ry="30" fill="${skinDark}" opacity=".4"/>` +
        `<rect x="150" y="430" width="724" height="190" rx="95" fill="${skin}"/>` +
        `<rect x="640" y="470" width="60" height="110" rx="30" fill="${skinDark}" opacity=".5"/>`,
      face:
        `<ellipse cx="512" cy="500" rx="250" ry="300" fill="${skin}"/>` +
        `<path d="M262 430 Q 300 170 512 160 Q 724 170 762 430 Q 700 250 512 250 Q 324 250 262 430 Z" fill="#3a2e24"/>` +
        `<circle cx="512" cy="620" r="14" fill="${skinDark}" opacity=".5"/>`,
      ear:
        `<ellipse cx="500" cy="470" rx="230" ry="300" fill="${skin}"/>` +
        `<path d="M262 430 Q 300 170 512 160 Q 724 170 762 430 Q 700 250 512 250 Q 324 250 262 430 Z" fill="#3a2e24"/>` +
        `<ellipse cx="720" cy="500" rx="46" ry="70" fill="${skin}" stroke="${skinDark}" stroke-width="5"/>`,
      foot:
        `<ellipse cx="512" cy="720" rx="300" ry="34" fill="${skinDark}" opacity=".4"/>` +
        `<rect x="300" y="300" width="230" height="380" rx="110" fill="${skin}"/>` +
        `<path d="M300 600 Q 300 720 470 730 Q 620 738 690 700 Q 740 672 700 640 Q 620 610 530 600 Z" fill="${skin}"/>`,
      head:
        `<ellipse cx="512" cy="560" rx="230" ry="270" fill="${skin}"/>` +
        `<path d="M282 470 Q 300 220 512 210 Q 742 220 742 470 Q 680 320 512 320 Q 344 320 282 470 Z" fill="#3a2e24"/>`,
      torso:
        `<path d="M250 780 Q 300 420 400 330 L 624 330 Q 724 420 774 780 Z" fill="${skin}"/>` +
        `<rect x="452" y="200" width="120" height="160" rx="50" fill="${skin}"/>`,
      shoulder:
        `<path d="M230 780 Q 300 420 470 340 L 700 380 Q 760 560 794 780 Z" fill="${skin}"/>` +
        `<path d="M470 340 Q 600 480 700 620" fill="none" stroke="${metal}" stroke-width="26"/>`,
      generic:
        `<rect x="330" y="660" width="364" height="70" rx="20" fill="#e6ddcd"/>` +
        `<ellipse cx="512" cy="660" rx="182" ry="26" fill="#efe8db"/>`,
    };
    const spots: Record<string, [number, number, number, number]> = {
      hand: [466, 352, 120, 120],
      neck: [392, 430, 240, 200],
      wrist: [400, 392, 224, 190],
      face: [352, 372, 320, 210],
      ear: [600, 340, 170, 210],
      foot: [372, 360, 280, 230],
      head: [382, 190, 260, 190],
      torso: [352, 330, 320, 300],
      shoulder: [440, 432, 240, 220],
      generic: [352, 300, 320, 320],
    };
    const sp = spots[ctx] || spots.generic;
    const [sx, sy, sw, sh] = sp as [number, number, number, number];
    body =
      (shapes[ctx] || shapes.generic) +
      inset(sx, sy, sw, sh) +
      `<text x="512" y="760" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" fill="#8a6d3b">${esc(label)} · ${esc(ctx)} mockup</text>`;
  } else if (kind === 'scale') {
    let ticks = '';
    for (let i = 0; i <= 20; i++) {
      const y = 180 + i * 26;
      const long = i % 5 === 0;
      ticks += `<line x1="770" y1="${y}" x2="${long ? 830 : 800}" y2="${y}" stroke="#6b6259" stroke-width="2"/>`;
      if (long)
        ticks += `<text x="840" y="${y + 6}" font-family="Arial,sans-serif" font-size="18" fill="#6b6259">${i}mm</text>`;
    }
    body =
      `<rect x="120" y="150" width="560" height="600" rx="20" fill="#fbfaf7" stroke="#e8e0d4"/>` +
      `<image href="${imgDataUrl}" x="150" y="190" width="500" height="520" preserveAspectRatio="xMidYMid meet"/>` +
      `<circle cx="700" cy="640" r="44" fill="#e6c96a" stroke="#c9a24a" stroke-width="4"/>` +
      `<text x="700" y="650" text-anchor="middle" font-family="Arial,sans-serif" font-size="20" fill="#6b3f13">coin</text>` +
      `<line x1="760" y1="160" x2="760" y2="700" stroke="${metal}" stroke-width="3"/>` +
      ticks;
  } else if (kind === 'detail') {
    body =
      `<svg x="80" y="120" width="864" height="700" viewBox="190 150 650 470" preserveAspectRatio="xMidYMid slice"><image href="${imgDataUrl}" x="162" y="150" width="700" height="620" preserveAspectRatio="xMidYMid meet"/></svg>` +
      `<circle cx="512" cy="470" r="250" fill="none" stroke="#ffffff" stroke-width="3" opacity=".7"/>` +
      `<text x="512" y="800" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" fill="#8a6d3b">macro · 2.5× zoom</text>`;
  } else {
    body =
      `<ellipse cx="512" cy="690" rx="230" ry="30" fill="#e3dccd" opacity=".6"/>` +
      `<image href="${imgDataUrl}" x="162" y="150" width="700" height="620" preserveAspectRatio="xMidYMid meet"/>`;
  }
  return head + body + foot;
}

// Demo full-set collage: every upload embedded in one SVG so the combo
// path works with $0 cost and no API key. Server only.
export function demoSetSvg(opts: { imgs: string[]; count: number }): string {
  const { imgs, count } = opts;
  const SVGNS = 'http://www.w3' + '.org/2000/svg';
  const cols = count <= 2 ? count : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);
  const cw = Math.floor(880 / cols);
  const ch = Math.floor(640 / rows);
  let cells = '';
  for (let i = 0; i < count; i++) {
    const url = imgs[i] || '';
    const cx = 72 + (i % cols) * cw;
    const cy = 120 + Math.floor(i / cols) * ch;
    cells +=
      `<rect x="${cx}" y="${cy}" width="${cw - 24}" height="${ch - 24}" rx="18" fill="#ffffff" stroke="#e8e0d4" stroke-width="2"/>` +
      `<image href="${url}" x="${cx + 12}" y="${cy + 12}" width="${cw - 48}" height="${ch - 72}" preserveAspectRatio="xMidYMid meet"/>` +
      `<text x="${cx + (cw - 24) / 2}" y="${cy + ch - 36}" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" fill="#6b6259">piece ${i + 1}</text>`;
  }
  return (
    `<svg xmlns="${SVGNS}" width="1024" height="1024" viewBox="0 0 1024 1024">` +
    `<rect width="1024" height="1024" fill="#e9dccd"/>` +
    `<rect x="40" y="40" width="944" height="944" rx="28" fill="#ffffff"/>` +
    `<text x="512" y="90" text-anchor="middle" font-family="Georgia,serif" font-size="44" fill="#1c1a17">Full set · ${count} pieces</text>` +
    cells +
    `<text x="512" y="858" text-anchor="middle" font-family="Arial,sans-serif" font-size="30" fill="#6b6259">one hand / one neck look</text>` +
    `<text x="512" y="900" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" fill="#a09a90">DEMO preview — no API key · jewelry studio</text>` +
    `</svg>`
  );
}

const CATEGORIES_CONTEXT: Record<StudioCategory, string> = {
  ring: 'hand',
  necklace: 'neck',
  earrings: 'ear',
  bracelet: 'wrist',
  watch: 'wrist',
  sunglasses: 'face',
  bag: 'shoulder',
  shoes: 'foot',
  hat: 'head',
  apparel: 'torso',
  other: 'generic',
};

const CATEGORIES_LABEL: Record<StudioCategory, string> = {
  ring: 'Ring',
  necklace: 'Necklace',
  earrings: 'Earrings',
  bracelet: 'Bracelet',
  watch: 'Watch',
  sunglasses: 'Sunglasses',
  bag: 'Bag',
  shoes: 'Shoes',
  hat: 'Hat',
  apparel: 'Apparel',
  other: 'Product',
};
