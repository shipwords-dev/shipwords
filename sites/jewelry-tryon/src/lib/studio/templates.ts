// Template library metadata (client-safe: no prompts, no server strings).
// Display copy only. Long image prompts live in templates.server.ts so
// check-site's server-text scan stays green. 20 ready looks: ring on hand,
// necklace on neck, earrings on ear (+ a few wrist/flat complements).
// Recreate = pick category + style, no prompt writing.

export interface StudioTemplate {
  id: string;
  category: 'ring' | 'necklace' | 'earrings' | 'bracelet' | 'watch';
  name: string;
  blurb: string;
  preview: string;
}

export const TEMPLATES: StudioTemplate[] = [
  // ---- Ring on hand (8) ----
  { id: 'ring-natural-hand', category: 'ring', name: 'Natural hand', blurb: 'Daylight hand, soft shadow', preview: '/demo/after-use.png' },
  { id: 'ring-marble-top', category: 'ring', name: 'Marble top', blurb: 'White marble flat lay', preview: '/demo/after-white.svg' },
  { id: 'ring-soft-window', category: 'ring', name: 'Window light', blurb: 'Soft side light, calm', preview: '/ring-worn.webp' },
  { id: 'ring-stack-fingers', category: 'ring', name: 'Stacked fingers', blurb: 'Two fingers, styled', preview: '/demo/after-use.png' },
  { id: 'ring-macro-stone', category: 'ring', name: 'Stone macro', blurb: '2.5x zoom on setting', preview: '/demo/after-detail.svg' },
  { id: 'ring-scale-coin', category: 'ring', name: 'Coin scale', blurb: 'Coin + mm ruler', preview: '/demo/after-scale.svg' },
  { id: 'ring-gift-box', category: 'ring', name: 'Gift box', blurb: 'Box open, ribbon', preview: '/ring-white.webp' },
  { id: 'ring-coffee-look', category: 'ring', name: 'Coffee table', blurb: 'Cup + linen backdrop', preview: '/demo/after-use.png' },
  // ---- Necklace on neck (6) ----
  { id: 'neck-collar-bust', category: 'necklace', name: 'Collar bust', blurb: 'Bust, collarbone line', preview: '/demo/after-use.png' },
  { id: 'neck-silk-flat', category: 'necklace', name: 'Silk flat', blurb: 'Champagne silk base', preview: '/demo/after-white.svg' },
  { id: 'neck-layered-look', category: 'necklace', name: 'Layered neck', blurb: 'Two chains, one neck', preview: '/demo/after-use.png' },
  { id: 'neck-pearl-bust', category: 'necklace', name: 'Pearl bust', blurb: 'Pearls, soft daylight', preview: '/ring-white.webp' },
  { id: 'neck-pendant-macro', category: 'necklace', name: 'Pendant macro', blurb: 'Clasp + texture zoom', preview: '/demo/after-detail.svg' },
  { id: 'neck-scale-ruler', category: 'necklace', name: 'Length scale', blurb: 'Ruler + coin ref', preview: '/demo/after-scale.svg' },
  // ---- Earrings on ear (6) ----
  { id: 'ear-side-profile', category: 'earrings', name: 'Side profile', blurb: 'Ear close-up, hair up', preview: '/demo/after-use.png' },
  { id: 'ear-pearl-stud', category: 'earrings', name: 'Pearl stud', blurb: 'Single stud, daylight', preview: '/demo/after-white.svg' },
  { id: 'ear-hoop-pair', category: 'earrings', name: 'Hoop pair', blurb: 'Both hoops, marble', preview: '/ring-white.webp' },
  { id: 'ear-model-smile', category: 'earrings', name: 'Model smile', blurb: 'Face, both ears out', preview: '/demo/after-use.png' },
  { id: 'ear-macro-pair', category: 'earrings', name: 'Pair macro', blurb: 'Backs + shine zoom', preview: '/demo/after-detail.svg' },
  { id: 'ear-gift-card', category: 'earrings', name: 'Gift card', blurb: 'Carded pair, kraft', preview: '/demo/after-scale.svg' },
];

export const TEMPLATE_IDS = new Set(TEMPLATES.map((t) => t.id));

export function templateCategory(id: string | null): StudioTemplate['category'] | null {
  if (!id) return null;
  return TEMPLATES.find((t) => t.id === id)?.category ?? null;
}
