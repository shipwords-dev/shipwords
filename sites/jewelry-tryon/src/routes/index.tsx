import { pageHead } from '@shipwords/core/seo';
import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { m } from '~/paraglide/messages.js';
import site from '../../site.config';

// Jewelry studio home: 1 flat product photo in, 4 studio shots out.
// Free flow, no sign-in: cookie quota (3 batches) + server budget cap ($15).
// Copy lives here in English (production ships English only).

export const Route = createFileRoute('/')({
  head: () =>
    pageHead(site, {
      title: m.home_meta_title({ name: site.name }),
      description: m.home_meta_description(),
      path: '/',
      jsonLd: [
        {
          '@type': 'WebApplication',
          name: site.name,
          url: site.url,
          applicationCategory: 'MultimediaApplication',
          operatingSystem: 'Web',
        },
      ],
    }),
  component: StudioPage,
});

const CATS: Array<[string, string]> = [
  ['ring', 'Ring'],
  ['necklace', 'Necklace'],
  ['earrings', 'Earrings'],
  ['bracelet', 'Bracelet'],
  ['watch', 'Watch'],
  ['sunglasses', 'Sunglasses'],
  ['bag', 'Bag'],
  ['shoes', 'Shoes'],
  ['hat', 'Hat'],
  ['apparel', 'Apparel'],
  ['other', 'Other'],
];

interface StudioOutput {
  kind: string;
  label: string;
  url: string;
  generated?: boolean;
  error?: string | null;
}

interface StudioItem {
  source: number;
  fileName: string;
  outputs: StudioOutput[];
}

interface StudioResult {
  batchId: string;
  demo: boolean;
  kind: string;
  items: StudioItem[];
  writing?: { llm: boolean; model: string | null; copy?: string };
  images?: { configured: boolean; generated: number; failed: number };
  quota: { used: number; free: number; left: number };
  budget: { totalCost: number; limit: number; estCostCharged: number };
  zipUrl: string;
}

interface Status {
  demo: boolean;
  quota: { used: number; free: number; left: number };
  budget: { totalCost: number; limit: number };
}

function StudioPage() {
  const [kind, setKind] = useState('ring');
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [result, setResult] = useState<StudioResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      const r = await fetch('/api/studio/status');
      setStatus(await r.json());
    } catch {
      /* status bar stays blank until the server answers */
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  function pick(list: FileList | null) {
    const arr = Array.from(list ?? []).slice(0, 5);
    setFiles(arr);
    setPreviews(arr.map((f) => URL.createObjectURL(f)));
  }

  function sampleFile(): Promise<File> {
    const c = document.createElement('canvas');
    c.width = 800;
    c.height = 800;
    const x = c.getContext('2d')!;
    x.fillStyle = '#f4f1ea';
    x.fillRect(0, 0, 800, 800);
    x.fillStyle = '#d9c07a';
    x.fillRect(330, 110, 140, 580);
    x.fillStyle = '#2b2620';
    x.beginPath();
    x.arc(400, 400, 180, 0, 7);
    x.fill();
    x.strokeStyle = '#d9c07a';
    x.lineWidth = 10;
    x.beginPath();
    x.arc(400, 400, 150, 0, 7);
    x.stroke();
    x.strokeStyle = '#efe6cf';
    x.lineWidth = 6;
    x.beginPath();
    x.moveTo(400, 400);
    x.lineTo(400, 290);
    x.moveTo(400, 400);
    x.lineTo(475, 430);
    x.stroke();
    x.fillStyle = '#6b6259';
    x.font = '36px Arial';
    x.textAlign = 'center';
    x.fillText('SAMPLE WATCH', 400, 730);
    return new Promise((resolve) =>
      c.toBlob(
        (b) => resolve(new File([b!], 'sample-watch.jpg', { type: 'image/jpeg' })),
        'image/jpeg',
        0.9,
      ),
    );
  }

  async function run(list: File[]) {
    setError(null);
    if (!list.length) {
      setError('Pick at least 1 photo first.');
      return;
    }
    if (list.length > 5) {
      setError('Max 5 photos per batch.');
      return;
    }
    setRunning(true);
    try {
      const fd = new FormData();
      list.slice(0, 5).forEach((f) => fd.append('images', f));
      fd.append('kind', kind);
      const r = await fetch('/api/studio/generate', { method: 'POST', body: fd });
      const j = (await r.json()) as StudioResult & { error?: string };
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setResult(j);
      setFiles(list);
      void refresh();
    } catch (e) {
      setError(`${e instanceof Error ? e.message : 'Generate failed'} — you can retry.`);
    } finally {
      setRunning(false);
    }
  }

  return (
    <>
      <section className="tool" id="tool">
        <h1>One flat photo in. Four studio shots out.</h1>
        <p className="lead">
          White-bg main · in-use · size compare · detail macro — for rings, necklaces, watches,
          bags, shoes, apparel and more. No sign-in. 3 free batches per visitor. Max 5 photos per
          batch. ZIP downloads everything.
        </p>

        <form
          className="tool-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(files);
          }}
        >
          <label htmlFor="studio-files">1 · Upload product flat photo (max 5)</label>
          <input
            id="studio-files"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            onChange={(e) => pick(e.target.files)}
          />
          {previews.length > 0 && (
            <div className="references">
              {previews.map((src) => (
                <img key={src} src={src} alt="Upload preview" width={64} height={64} />
              ))}
            </div>
          )}
          <p>2 · Category</p>
          <div className="tool-chips" role="group" aria-label="Category">
            {CATS.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={kind === k ? 'chip on' : 'chip'}
                onClick={() => setKind(k)}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="submit" className="primary" disabled={running}>
            {running ? 'Generating…' : 'Generate 4 shots'}
          </button>
          <button
            type="button"
            className="button"
            disabled={running}
            onClick={() => {
              setKind('watch');
              void sampleFile().then((f) => {
                setPreviews([URL.createObjectURL(f)]);
                void run([f]);
              });
            }}
          >
            Try a sample product (no upload needed)
          </button>
          <button
            type="button"
            className="button"
            disabled={!result}
            onClick={() => result && (window.location.href = result.zipUrl)}
          >
            Download ZIP of last batch
          </button>
          <button
            type="button"
            className="button"
            disabled={!result || running}
            onClick={() => void run(files)}
          >
            Retry last batch
          </button>
          {error && <p className="error">{error}</p>}
          <p className="muted">
            {status
              ? `${status.demo ? 'DEMO composites' : 'LIVE images'} · Free left: ${status.quota.left}/${status.quota.free} · Spent $${status.budget.totalCost.toFixed(2)} / $${status.budget.limit}`
              : 'Loading quota…'}
          </p>
        </form>

        {result && (
          <div className="results" id="results">
            <div className="job">
              <p className="job-prompt">
                Batch {result.batchId} · {result.kind} · {result.demo ? 'DEMO composites' : 'LIVE API'}
                {result.writing?.llm ? ` · ✍️ ${result.writing.model}` : ''} · quota left{' '}
                {result.quota.left} · <a href={result.zipUrl}>ZIP</a>
              </p>
              {result.writing?.copy && <p className="muted">{result.writing.copy}</p>}
            </div>
            {result.items.map((it) => (
              <div className="job" key={it.source}>
                <p className="job-prompt">
                  Source {it.source} · {it.fileName}
                </p>
                <div className="shots">
                  {it.outputs.map((o) => (
                    <figure className="shot" key={o.url}>
                      <img loading="lazy" src={o.url} alt={o.label} />
                      <figcaption>
                        {o.label}
                        {o.generated ? ' · live' : ''}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="content">
        <h2>How it works</h2>
        <ol>
          <li>Upload 1 flat product photo (white background works best).</li>
          <li>Pick the category so the in-use shot lands on the right body part.</li>
          <li>Download the 4 shots or the whole batch as ZIP.</li>
        </ol>
      </section>

      <section className="content" id="pricing">
        <h2>Free quota</h2>
        <p>
          3 batches per visitor, no sign-in, no checkout. Each batch holds up to 5 photos and
          returns 4 studio shots per photo. Generation spend is capped at $15 server-wide; when the
          cap is reached new batches pause until the owner raises it.
        </p>
      </section>
    </>
  );
}
