import { definePublicModels } from '@shipwords/jobs/models';

// Public catalog for the jewelry studio. The free studio flow itself runs on the
// server-only routes under src/routes/api/studio/* (no credits, no sign-in, cookie
// quota + budget cap ported 1:1 from the verified jewelry-tryon build). This entry
// keeps the shared jobs pipeline available for a future paid tier: 1 batch = 1 job,
// up to 5 reference photos, guest-friendly, 1:1 output.
export default definePublicModels([
  {
    id: 'jewelry-studio',
    name: 'Jewelry Studio 4-shot',
    kind: 'image',
    credits: 0,
    guest: true,
    allowedParameters: ['aspect_ratio', 'category'],
    defaults: { aspect_ratio: '1:1', category: 'ring' },
    maxReferences: 5,
  },
]);
