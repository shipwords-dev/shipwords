// Product categories for the jewelry studio (ported 1:1 from the verified jewelry-tryon build).
// Server only: prompts and placements stay out of the browser bundle.

export const CATEGORIES = {
  ring: { context: 'hand', label: 'Ring' },
  necklace: { context: 'neck', label: 'Necklace' },
  earrings: { context: 'ear', label: 'Earrings' },
  bracelet: { context: 'wrist', label: 'Bracelet' },
  watch: { context: 'wrist', label: 'Watch' },
  sunglasses: { context: 'face', label: 'Sunglasses' },
  bag: { context: 'shoulder', label: 'Bag' },
  shoes: { context: 'foot', label: 'Shoes' },
  hat: { context: 'head', label: 'Hat' },
  apparel: { context: 'torso', label: 'Apparel' },
  other: { context: 'generic', label: 'Product' },
} as const;

export type StudioCategory = keyof typeof CATEGORIES;

export function normCategory(v: unknown): StudioCategory {
  return typeof v === 'string' && Object.hasOwn(CATEGORIES, v) ? (v as StudioCategory) : 'other';
}

export interface Scene {
  kind: 'white' | 'use' | 'scale' | 'detail' | 'ghost';
  title: string;
  sub: string;
  prompt: string;
}

const CATEGORY_LABEL: Record<StudioCategory, string> = {
  ring: 'ring',
  necklace: 'necklace',
  earrings: 'earrings',
  bracelet: 'bracelet',
  watch: 'watch',
  sunglasses: 'sunglasses',
  bag: 'bag',
  shoes: 'shoes',
  hat: 'hat',
  apparel: 'apparel',
  other: 'product',
};

const WEAR_CONTEXT: Record<StudioCategory, string> = {
  ring: 'worn on a model hand',
  necklace: 'worn on a neck',
  earrings: 'worn on an ear',
  bracelet: 'worn on a wrist',
  watch: 'worn on a wrist',
  sunglasses: 'worn on a face',
  bag: 'carried on a shoulder',
  shoes: 'worn on a foot',
  hat: 'worn on a head',
  apparel: 'worn on a model torso',
  other: 'shown in use',
};

export function fallbackScenes(category: StudioCategory): Scene[] {
  const item = CATEGORY_LABEL[category];
  const worn = WEAR_CONTEXT[category];
  return [
    {
      kind: 'white',
      title: 'Main — pure white',
      sub: 'RGB 255 · soft shadow · 1:1',
      prompt: `Packshot of the ${item} on a seamless pure white background, soft shadow, centered, 1:1.`,
    },
    {
      kind: 'use',
      title: 'In use',
      sub: `${item} ${worn}`,
      prompt: `The ${item} ${worn}, natural light, shallow depth of field, lifestyle product photo.`,
    },
    {
      kind: 'scale',
      title: 'Size compare',
      sub: `${item} vs coin · ruler in mm`,
      prompt: `Top-down flat lay of the ${item} next to a coin with a millimeter ruler, sharp focus, accurate proportions.`,
    },
    {
      kind: 'detail',
      title: 'Detail macro',
      sub: 'Zoom 2.5x · texture & finish',
      prompt: `Extreme macro of the ${item}, revealing surface texture, edges and material finish.`,
    },
  ];
}

/** The paid pack substitutes a ghost mannequin display for the free size-reference image. */
export function paidStudioScenes(category: StudioCategory): Scene[] {
  const item = CATEGORY_LABEL[category];
  return fallbackScenes(category).map((scene) =>
    scene.kind !== 'scale'
      ? scene
      : {
          kind: 'ghost',
          title: 'Invisible mannequin',
          sub: 'Neutral studio display',
          prompt: `Show the exact reference ${item} held in its natural worn shape on an invisible mannequin.
      If the object cannot plausibly float, use a colorless support entirely hidden behind it.
      The product alone is visible. Preserve its materials, stone count, shape, scale and design.
      No person, skin, visible stand, lettering, or added jewelry. Use a soft neutral studio backdrop.`,
        },
  );
}

/** Prompt sent to /v1/images/generations for a real shot (original photo passed as reference by the caller). */
export function imagePrompt(scene: Scene, category: StudioCategory): string {
  const cat = CATEGORIES[category].label;
  return `${scene.prompt} Product category: ${cat}. Photorealistic commercial studio photography, 1024x1024, no text, no watermark.`;
}

/** Prompt for the "body only" image used by the composite path: no product of any kind. */
export function bodyPrompt(category: StudioCategory): string {
  const map: Record<StudioCategory, string> = {
    ring: 'a relaxed human hand resting palm-down on a light neutral studio surface, fingers gently spread, ring finger completely empty with no jewelry',
    necklace: 'the neck and collarbone of a person, bare skin, no necklace and no jewelry, soft daylight',
    earrings: 'a side profile of a person\u2019s head and ear, bare earlobe, no earrings and no jewelry',
    bracelet: 'a bare human wrist and forearm on a neutral surface, no bracelet and no watch',
    watch: 'a bare human wrist and forearm on a neutral surface, no watch and no bracelet',
    sunglasses: 'a close-up of a person\u2019s face, eyes and nose bridge, no glasses and no sunglasses',
    shoes: 'a bare human foot and lower leg on a neutral surface, no shoes and no socks',
    hat: 'a person\u2019s bare head and hair, no hat and no accessories',
    apparel:
      'a person\u2019s torso in plain neutral clothing with no patterns or logos, standing, no outerwear',
    bag: 'a person\u2019s shoulder and torso in neutral clothing, empty hands, no bag',
    other: 'a clean neutral studio scene with empty space for a product',
  };
  return `Photorealistic photo of ${map[category]}. Soft diffused studio lighting, shallow depth of field, 1024x1024, no text, no watermark, no product of any kind.`;
}
