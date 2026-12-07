import { serverModels } from '@shipwords/jobs/models';
import catalog from '../site.models';

// Server only (never import from pages): the upstream side of each model in site.models.ts, by ID.
// gpt-image-2.5 with the upload as reference image; the free studio flow in
// src/routes/api/studio/* calls the same model directly (see src/lib/studio/imagegen.server.ts).
export default serverModels(catalog, {
  'jewelry-studio': {
    upstream: 'yir',
    upstreamModel: 'openai/gpt-image-2.5',
    maxCost: '0.40',
    timeoutMinutes: 10,
  },
});
