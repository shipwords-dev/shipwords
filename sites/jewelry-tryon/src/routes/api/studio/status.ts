import { createFileRoute } from '@tanstack/react-router';
import { imageConfigured, IMG_MODEL } from '~/lib/studio/imagegen.server';
import { llmConfigured, LLM_MODEL } from '~/lib/studio/llm.server';
import {
  BUDGET_LIMIT,
  FREE_PER_VISITOR,
  getUsage,
  getVisitors,
  jsonWithVisitor,
  REAL_IMAGE_KINDS,
  visitorIdOf,
} from '~/lib/studio/store.server';

export const Route = createFileRoute('/api/studio/status')({
  server: {
    handlers: {
      GET: ({ request }) => {
        const { id, fresh } = visitorIdOf(request);
        const usage = getUsage();
        const visitors = getVisitors();
        const used = visitors[id] || 0;
        return jsonWithVisitor(
          {
            demo: !imageConfigured(),
            llm: { configured: llmConfigured(), model: llmConfigured() ? LLM_MODEL : null },
            images: { configured: imageConfigured(), model: imageConfigured() ? IMG_MODEL : null, realKinds: REAL_IMAGE_KINDS },
            quota: { used, free: FREE_PER_VISITOR, left: Math.max(0, FREE_PER_VISITOR - used) },
            budget: { totalCost: usage.totalCost, limit: BUDGET_LIMIT, calls: usage.calls },
          },
          id,
          fresh,
        );
      },
    },
  },
});
