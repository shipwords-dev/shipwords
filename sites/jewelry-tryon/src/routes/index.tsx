import { pageHead } from '@shipwords/core/seo';
import { createFileRoute, getRouteApi } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { authClient } from '~/lib/auth';
import { m } from '~/paraglide/messages.js';
import { Plans } from '~/site/pricing';
import site from '../../site.config';

const root = getRouteApi('__root__');

// Jewelry studio home: 1 flat product photo in, 4 studio shots out.
// The studio has a guest trial and a signed-in credits checkout.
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
  paid?: boolean;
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
  const config = root.useLoaderData();
  const session = authClient(config.googleClientId).useSession();
  const [useCredits, setUseCredits] = useState(false);
  const previousRequest = useRef<{ files: File[]; kind: string; id: string } | null>(null);
  const [kind, setKind] = useState('ring');
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [result, setResult] = useState<StudioResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch('/api/studio/status');
      setStatus(await r.json());
    } catch {
      /* status bar stays blank until the server answers */
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file));
    setPreviews(urls);
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [files]);

  function pick(list: FileList | null) {
    if (!list?.length) return;
    setError(list.length > 5 ? 'Only the first five photos were selected.' : null);
    setFiles(Array.from(list).slice(0, 5));
  }

  async function loadSample() {
    try {
      const response = await fetch('/ring-flat.webp');
      if (!response.ok) throw new Error();
      setFiles([new File([await response.blob()], 'emerald-ring.webp', { type: 'image/webp' })]);
      setKind('ring');
      setUseCredits(false);
      setError(null);
    } catch {
      setError('The sample could not load. Try again or choose your own photo.');
    }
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
      for (const photo of list) fd.append('images', photo);
      fd.append('kind', kind);
      if (useCredits) {
        if (previousRequest.current?.files !== list || previousRequest.current.kind !== kind) {
          previousRequest.current = { files: list, kind, id: crypto.randomUUID() };
        }
        fd.append('billing', 'credits');
        fd.append('requestId', previousRequest.current.id);
      }
      const r = await fetch('/api/studio/generate', { method: 'POST', body: fd });
      const j = (await r.json()) as StudioResult & { error?: string };
      if (!r.ok) {
        if (r.status < 500 && r.status !== 409) previousRequest.current = null;
        throw new Error(j.error || `HTTP ${r.status}`);
      }
      previousRequest.current = null;
      setResult(j);
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'We could not make your studio images.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <>
      <section className="studio-hero" aria-labelledby="studio-title">
        <div className="studio-hero-copy">
          <h1 id="studio-title">Studio photos for your jewelry.</h1>
          <p>
            Turn a single product photo into on-model, white-background, size reference and detail shots for
            your listings.
          </p>
          <div className="studio-hero-actions">
            <a className="primary studio-link" href="#tool">
              Create studio photos
            </a>
            <a className="studio-text-link" href="#pricing">
              See pricing
            </a>
          </div>
        </div>
        <figure className="studio-hero-figure">
          <div className="studio-contact-sheet">
            <figure>
              <img
                src="/ring-flat.webp"
                alt="A gold emerald ring photographed on cream paper"
                width="724"
                height="724"
              />
              <figcaption>Flat photo</figcaption>
            </figure>
            <figure>
              <img
                src="/ring-worn.webp"
                alt="An emerald signet ring worn on a hand"
                width="724"
                height="724"
                fetchPriority="high"
              />
              <figcaption>On model</figcaption>
            </figure>
            <figure>
              <img
                src="/ring-white.webp"
                alt="An emerald ring against a plain white background"
                width="724"
                height="724"
              />
              <figcaption>White background</figcaption>
            </figure>
          </div>
          <figcaption className="studio-figure-note">Illustrative styling example</figcaption>
        </figure>
      </section>

      <section className="studio-workbench" id="tool" aria-labelledby="workbench-title">
        <header className="studio-section-heading">
          <h2 id="workbench-title">Create your studio set</h2>
          <p>
            {status
              ? `${status.quota.left} of ${status.quota.free} free batches left`
              : 'Checking free batches…'}
          </p>
        </header>
        <form
          className="studio-form"
          aria-busy={running}
          onSubmit={(event) => {
            event.preventDefault();
            void run(files);
          }}
        >
          <fieldset disabled={running} className="studio-controls">
            <div className="studio-upload-area">
              <label className="studio-upload" htmlFor="studio-files">
                <svg
                  viewBox="0 0 24 24"
                  width="25"
                  height="25"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <path d="M12 15V4m-4 4 4-4 4 4M5 15v4h14v-4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <strong>
                  {files.length
                    ? `${files.length} ${files.length === 1 ? 'photo' : 'photos'} selected`
                    : 'Choose product photos'}
                </strong>
                <span>JPG, PNG or WebP · up to 5 photos</span>
                <input
                  id="studio-files"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  onChange={(event) => pick(event.target.files)}
                />
              </label>
              {previews.length > 0 && (
                <div className="references">
                  {previews.map((src, index) => (
                    <img
                      key={src}
                      src={src}
                      alt={files[index]?.name ?? 'Upload preview'}
                      width="64"
                      height="64"
                    />
                  ))}
                </div>
              )}
              <button type="button" className="studio-text-link" onClick={() => void loadSample()}>
                Load the sample ring
              </button>
            </div>
            <div className="studio-settings">
              <p className="studio-field-label" id="category-label">
                Product category
              </p>
              <fieldset className="tool-chips" aria-labelledby="category-label">
                {CATS.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={kind === value}
                    className={kind === value ? 'chip on' : 'chip'}
                    onClick={() => setKind(value)}
                  >
                    {label}
                  </button>
                ))}
              </fieldset>
              {config.checkoutAvailable && session.data && (
                <label className="studio-credit-option">
                  <input
                    type="checkbox"
                    checked={useCredits}
                    onChange={(event) => setUseCredits(event.target.checked)}
                  />
                  Use purchased credits · 4 per product photo
                </label>
              )}
              <button type="submit" className="primary studio-generate" disabled={!files.length}>
                {running
                  ? 'Creating studio images…'
                  : useCredits
                    ? `Generate · ${files.length * 4} credits`
                    : 'Generate studio images'}
              </button>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
            </div>
          </fieldset>
        </form>

        {result && (
          <div className="studio-results" id="results" aria-live="polite">
            <div className="studio-section-heading">
              <h2>Your studio images</h2>
              <a className="button studio-link" href={result.zipUrl}>
                Download ZIP
              </a>
            </div>
            {Boolean(result.images?.failed) && (
              <p className="muted">
                Some images could not be generated.{' '}
                {result.paid
                  ? 'The ZIP contains the available files.'
                  : 'Illustrated fallbacks are labeled below.'}
              </p>
            )}
            {result.items.map((item) => (
              <div className="studio-result-group" key={item.source}>
                <h3>{item.fileName}</h3>
                <div className="shots">
                  {item.outputs.map((output) => (
                    <figure className="shot" key={output.url}>
                      <img loading="lazy" src={output.url} alt={output.label} />
                      <figcaption>
                        {output.label}
                        {output.generated === false ? ' · Preview' : ''}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="studio-pricing" id="pricing" aria-labelledby="pricing-heading">
        <div>
          <h2 id="pricing-heading">From a test shot to a full shop</h2>
          <p>
            Start with three free batches. Use an image pack for more listings, with four studio shots per
            product photo.
          </p>
          <a href="#tool" className="studio-text-link">
            Try the studio free
          </a>
        </div>
        <Plans />
      </section>
    </>
  );
}
