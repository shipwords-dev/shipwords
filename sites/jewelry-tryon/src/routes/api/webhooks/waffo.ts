import { createFileRoute } from '@tanstack/react-router';
import { core } from '~/core.server';

export const Route = createFileRoute('/api/webhooks/waffo')({
  server: { handlers: { POST: ({ request }) => core.billing.webhook(request) } },
});
