import { createFileRoute } from '@tanstack/react-router';
import { testHookEnabled, USAGE_FILE, writeJson } from '~/lib/studio/store.server';

// Test-only helper: force usage near cap to verify 402. Disabled unless ALLOW_TEST_HOOK=1.
export const Route = createFileRoute('/api/studio/test-hook')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!testHookEnabled()) return Response.json({ error: 'disabled' }, { status: 403 });
        let body: { totalCost?: number } = {};
        try {
          body = (await request.json()) as { totalCost?: number };
        } catch {
          body = {};
        }
        writeJson(USAGE_FILE, { totalCost: Number(body.totalCost || 0), calls: 0 });
        return Response.json({ ok: true });
      },
    },
  },
});
