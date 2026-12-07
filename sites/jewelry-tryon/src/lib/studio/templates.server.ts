// Server-only template styles (prompts stay out of the browser bundle).
// Each template maps to a short style suffix appended to the image/body
// prompt for the in-use shot. Display names/blurbs live in templates.ts.

import { TEMPLATE_IDS } from './templates';

export function normTemplate(v: unknown): string | null {
  return typeof v === 'string' && TEMPLATE_IDS.has(v) ? v : null;
}

// Style suffixes keyed by template id. Wording is deliberately different
// from the client display copy so the server-text scan sees no overlap.
const STYLE: Record<string, { scene: string; body: string }> = {
  'ring-natural-hand': {
    scene: 'relaxed fingers in gentle sunlit ambience, true-to-life skin detail',
    body: 'a relaxed hand in gentle sunlit ambience with visible skin texture',
  },
  'ring-marble-top': {
    scene: 'resting above pale veined stone, airy bright styling',
    body: 'a hand resting above pale veined stone, airy bright styling',
  },
  'ring-soft-window': {
    scene: 'lit from a large side window, muted calm tones',
    body: 'a hand lit from a large side window, muted calm tones',
  },
  'ring-stack-fingers': {
    scene: 'two adjacent fingers styled together, editorial framing',
    body: 'two adjacent fingers styled together in an editorial frame',
  },
  'ring-macro-stone': {
    scene: 'extreme close framing on the mounting, crisp facet rendering',
    body: 'an extreme close hand crop framing the mounting crisply',
  },
  'ring-scale-coin': {
    scene: 'presented beside a coin with a millimeter scale, neutral top view',
    body: 'a neutral top-view hand pose suited to a size reference',
  },
  'ring-gift-box': {
    scene: 'nestled in an open gift case with ribbon, festive yet tidy',
    body: 'a hand offering an open gift case with ribbon, tidy scene',
  },
  'ring-coffee-look': {
    scene: 'beside a ceramic cup on washed linen, warm morning mood',
    body: 'a hand beside a ceramic cup on washed linen, warm morning mood',
  },
  'neck-collar-bust': {
    scene: 'draped at the collarbone of a display form, even studio glow',
    body: 'a collarbone and bare neckline under even studio glow',
  },
  'neck-silk-flat': {
    scene: 'laid on flowing champagne textile, soft folds',
    body: 'a neckline above flowing champagne textile with soft folds',
  },
  'neck-layered-look': {
    scene: 'two delicate strands layered on one neckline, balanced spacing',
    body: 'a neckline styled for two delicate layered strands',
  },
  'neck-pearl-bust': {
    scene: 'lustrous beads catching gentle daylight on a form',
    body: 'a bare neckline in gentle daylight for lustrous beads',
  },
  'neck-pendant-macro': {
    scene: 'tight focus on the pendant loop and metal grain',
    body: 'a steady neckline crop suited to a tight pendant focus',
  },
  'neck-scale-ruler': {
    scene: 'stretched beside a millimeter scale with a coin for size cues',
    body: 'a straight neckline pose suited to a length reference',
  },
  'ear-side-profile': {
    scene: 'side portrait with hair swept back, crisp lobe focus',
    body: 'a side portrait with hair swept back and a bare lobe',
  },
  'ear-pearl-stud': {
    scene: 'single bead catching daylight, minimal backdrop',
    body: 'an ear close-up in daylight with a bare lobe, minimal backdrop',
  },
  'ear-hoop-pair': {
    scene: 'matched pair resting on pale stone, symmetric layout',
    body: 'a three-quarter face angle showing both bare lobes',
  },
  'ear-model-smile': {
    scene: 'smiling sitter, both ears visible, effortless framing',
    body: 'a smiling sitter with both ears visible and no adornments',
  },
  'ear-macro-pair': {
    scene: 'tight focus on posts and backs, bright metal rendering',
    body: 'a steady ear crop suited to a tight post focus',
  },
  'ear-gift-card': {
    scene: 'mounted on a kraft display card, tidy retail styling',
    body: 'an ear close-up with tidy retail styling and bare lobe',
  },
};

const FALLBACK = {
  scene: 'clean commercial styling, soft diffused light',
  body: 'a clean studio pose with soft diffused light',
};

export function templateStyle(id: string | null): { scene: string; body: string } {
  if (id && STYLE[id]) return STYLE[id] as { scene: string; body: string };
  return FALLBACK;
}
