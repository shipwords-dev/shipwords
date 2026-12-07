import { createFileRoute } from '@tanstack/react-router';
import archiver from 'archiver';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { RESULT_DIR } from '~/lib/studio/store.server';

export const Route = createFileRoute('/api/studio/download/$batchId')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const batchId = String(params.batchId || '').replace(/[^a-zA-Z0-9_-]/g, '');
        const batchDir = path.join(RESULT_DIR, batchId);
        if (!batchId || !fs.existsSync(batchDir))
          return Response.json({ error: 'Batch not found (server may have restarted).' }, { status: 404 });
        const archive = archiver('zip', { zlib: { level: 9 } });
        const out = new PassThrough();
        const chunks: Buffer[] = [];
        out.on('data', (c: Buffer) => chunks.push(c));
        const done = new Promise<void>((resolve, reject) => {
          out.on('end', () => resolve());
          out.on('error', reject);
          archive.on('error', reject);
        });
        archive.pipe(out);
        archive.directory(batchDir, false);
        await archive.finalize();
        await done;
        return new Response(Buffer.concat(chunks), {
          headers: {
            'Content-Type': 'application/zip',
            'Content-Disposition': `attachment; filename="jewelry-${batchId}.zip"`,
          },
        });
      },
    },
  },
});
