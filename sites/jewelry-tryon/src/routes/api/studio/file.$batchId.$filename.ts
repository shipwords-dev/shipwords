import { createFileRoute } from '@tanstack/react-router';
import fs from 'node:fs';
import path from 'node:path';
import { RESULT_DIR } from '~/lib/studio/store.server';

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

export const Route = createFileRoute('/api/studio/file/$batchId/$filename')({
  server: {
    handlers: {
      GET: ({ params }) => {
        const batchId = String(params.batchId || '').replace(/[^a-zA-Z0-9_-]/g, '');
        const filename = String(params.filename || '').replace(/[^a-zA-Z0-9_.-]/g, '');
        if (!batchId || !filename) return Response.json({ error: 'Not found.' }, { status: 404 });
        const file = path.join(RESULT_DIR, batchId, filename);
        // Stay inside the results dir (no path traversal).
        if (path.relative(RESULT_DIR, file).startsWith('..') || !fs.existsSync(file))
          return Response.json({ error: 'Not found.' }, { status: 404 });
        const ext = path.extname(filename).toLowerCase();
        const buf = fs.readFileSync(file);
        return new Response(new Uint8Array(buf), {
          headers: {
            'Content-Type': MIME[ext] || 'application/octet-stream',
            'Cache-Control': 'public, max-age=31536000, immutable',
          },
        });
      },
    },
  },
});
