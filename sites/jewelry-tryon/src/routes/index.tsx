import { pageHead } from '@shipwords/core/seo';
import { createFileRoute, getRouteApi } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { authClient } from '~/lib/auth';
import { TEMPLATES } from '~/lib/studio/templates';
import { m } from '~/paraglide/messages.js';
import { Plans } from '~/site/pricing';
import site from '../../site.config';

const root = getRouteApi('__root__');

// Jewelry studio home: 1 flat product photo in, 4 Etsy-ready shots out.
// Warm-paper Etsy landing (approved screenshots): one-sentence hero, real
// before→after proof, 3 steps, free allowance, fidelity-first FAQ.
// Flow logic (status/generate/ZIP/quota) is byte-identical to the verified
// prototype flow; only presentation changed. Copy is English-only.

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

// Luxury lookbook: one editorial preview per category (existing public assets only).
const CAT_PREVIEW: Record<string, string> = {
  ring: '/ring-worn.webp',
  necklace: '/demo/after-use.png',
  earrings: '/demo/after-detail.svg',
  bracelet: '/ring-white.webp',
  watch: '/demo/after-white.svg',
  sunglasses: '/demo/after-scale.svg',
  bag: '/demo/before.jpg',
  shoes: '/demo/after-white.svg',
  hat: '/demo/after-use.png',
  apparel: '/ring-flat.webp',
  other: '/demo/after-detail.svg',
};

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
  template?: string | null;
  combo?: { requested: boolean; rendered: boolean; error?: string };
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

const SHOTS = [
  {
    src: '/demo/after-white.svg',
    alt: 'White-background main shot example',
    title: '1 · White-bg main',
    body: 'Pure-white cover that pops in search and matches Etsy’s clean look.',
  },
  {
    src: '/demo/after-use.png',
    alt: 'On-hand lifestyle shot example',
    title: '2 · On-hand / in-use',
    body: 'Shown worn or carried, by category (hand, neck, wrist, ear…). Ends “will it suit me?” doubts.',
  },
  {
    src: '/demo/after-scale.svg',
    alt: 'Size compare shot example',
    title: '3 · Size compare',
    body: 'Coin + millimeter ruler in frame. Sets honest expectations, cuts “smaller than expected” reviews.',
  },
  {
    src: '/demo/after-detail.svg',
    alt: 'Detail macro shot example',
    title: '4 · Detail macro',
    body: '2.5× close-up of texture, stones, stitching — the zoom shot that justifies your price.',
  },
];

function StudioPage() {
  const config = root.useLoaderData();
  const session = authClient(config.googleClientId).useSession();
  const [useCredits, setUseCredits] = useState(false);
  const previousRequest = useRef<{ files: File[]; kind: string; id: string } | null>(null);
  const [kind, setKind] = useState('ring');
  const [template, setTemplate] = useState<string | null>(null);
  const [tplFilter, setTplFilter] = useState('all');
  const [combo, setCombo] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [result, setResult] = useState<StudioResult | null>(null);
  const lastFiles = useRef<File[]>([]);
  const [lastZip, setLastZip] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [dragOver, setDragOver] = useState(false);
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

  async function recreate(tplId: string, tplKind: string) {
    setKind(tplKind);
    setTemplate(tplId);
    setError(null);
    document.getElementById('tool')?.scrollIntoView({ behavior: 'smooth' });
    if (files.length) {
      await run(files, { template: tplId, combo });
    } else {
      // No upload yet: load the sample so Recreate works in one click, no prompt needed.
      try {
        const response = await fetch('/ring-flat.webp');
        if (!response.ok) throw new Error();
        const sample = [new File([await response.blob()], 'emerald-ring.webp', { type: 'image/webp' })];
        setFiles(sample);
        await run(sample, { template: tplId, combo });
      } catch {
        setError('Pick a photo first, then press Recreate.');
      }
    }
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

  async function run(list: File[], opts?: { template?: string | null; combo?: boolean }) {
    setError(null);
    const tpl = opts?.template !== undefined ? opts.template : template;
    const wantCombo = opts?.combo !== undefined ? opts.combo : combo;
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
      if (tpl) fd.append('template', tpl);
      if (wantCombo && list.length >= 2) fd.append('combo', '1');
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
      lastFiles.current = list;
      setLastZip(j.zipUrl);
      setResult(j);
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'We could not make your studio images.');
    } finally {
      setRunning(false);
    }
  }

  const left = status ? `${status.quota.left} of ${status.quota.free} free batches left` : 'Checking free batches…';

  return (
    <div className="jt">
      <div className="jt-strip" role="status">
        <span className="jt-brand">◇ TryOn Studio</span>
        <span className="jt-badge">{status ? (status.demo ? 'DEMO' : 'LIVE') : '…'}</span>
        <span className="jt-pill">{status ? `Free left: ${status.quota.left}/${status.quota.free}` : '…'}</span>
        <a className="jt-strip-cta" href="#tool">
          Start free →
        </a>
      </div>

      <section className="jt-hero" aria-labelledby="studio-title">
        <p className="jt-eyebrow">Made for Etsy sellers</p>
        <h1 id="studio-title">
          Turn 1 flat photo into <em>4 Etsy-ready shots</em>.
        </h1>
        <p className="jt-lede">
          White-background main, on-hand lifestyle, size compare &amp; detail macro — in about 30 seconds.
          List faster, answer fewer “how big is it?” messages, and look like a studio did it.
        </p>
        <div className="jt-cta-row">
          <a className="jt-btn" href="#tool">
            Make my 4 shots — free
          </a>
          <a className="jt-btn sec" href="#compare">
            See before → after
          </a>
        </div>
        <ul className="jt-trust">
          <li>No login, no app to install</li>
          <li>3 free batches per visitor</li>
          <li>ZIP download included</li>
          <li>Rings, necklaces, watches, bags &amp; more</li>
        </ul>
      </section>

      <section className="jt-block" id="compare" aria-labelledby="compare-heading">
        <p className="jt-kicker">Before → after</p>
        <h2 id="compare-heading">From a gray phone snap to a listing buyers trust.</h2>
        <p className="jt-secs">
          Shoppers zoom, check the scale, and picture it worn. One flat photo can’t do all three — this set
          can. Below: a real ring run through this studio.
        </p>
        <div className="jt-ba">
          <figure className="jt-frame">
            <img
              src="/demo/before.jpg"
              alt="Flat ring photo uploaded by the seller"
              loading="lazy"
              className="jt-contain"
            />
            <figcaption>
              <span className="jt-tag before">Before</span>
              <strong>What you upload:</strong> 1 flat product photo (phone pic is fine).
            </figcaption>
          </figure>
          <figure className="jt-frame">
            <div className="jt-after-grid">
              <div className="jt-mini">
                <img src="/demo/after-white.svg" alt="White-background main shot" loading="lazy" />
                <p>
                  <strong>1 · White-bg main</strong>Clean cover image for search
                </p>
              </div>
              <div className="jt-mini">
                <img src="/demo/after-use.png" alt="Ring shown worn on a hand" loading="lazy" />
                <p>
                  <strong>2 · On-hand lifestyle</strong>“How does it look worn?”
                </p>
              </div>
              <div className="jt-mini">
                <img src="/demo/after-scale.svg" alt="Size compare with coin and ruler" loading="lazy" />
                <p>
                  <strong>3 · Size compare</strong>Coin + mm ruler, fewer returns
                </p>
              </div>
              <div className="jt-mini">
                <img src="/demo/after-detail.svg" alt="Detail macro close-up" loading="lazy" />
                <p>
                  <strong>4 · Detail macro</strong>Texture &amp; finish, 2.5× zoom
                </p>
              </div>
            </div>
            <figcaption>
              <span className="jt-tag after">After</span>
              <strong>What you download:</strong> 4 studio shots + ZIP of everything.
            </figcaption>
          </figure>
        </div>
        <p className="jt-fidelity">
          🔒 <strong>Proportion promise:</strong> the on-hand shot composites your{' '}
          <u>original product pixels</u> onto a generated hand/background — we never let the model redraw your
          piece, and a pixel self-check flags any mismatch.{' '}
          <span className="muted">Above: real output from this studio (ring sample; on-hand shot is a LIVE composite).</span>
        </p>
      </section>

      <section className="jt-block" aria-labelledby="get-heading">
        <p className="jt-kicker">What you get</p>
        <h2 id="get-heading">Four shots that answer every buyer question.</h2>
        <p className="jt-secs">
          Etsy rewards listings people click, zoom, and favorite. Each frame in the set has one job.
        </p>
        <div className="jt-shots">
          {SHOTS.map((shot) => (
            <div className="jt-shot" key={shot.title}>
              <img src={shot.src} alt={shot.alt} loading="lazy" />
              <div className="jt-shot-txt">
                <strong>{shot.title}</strong>
                <p>{shot.body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="jt-block" aria-labelledby="how-heading">
        <p className="jt-kicker">How it works</p>
        <h2 id="how-heading">Three steps, about 30 seconds.</h2>
        <p className="jt-secs">Same flow every time. No editing skills needed.</p>
        <div className="jt-steps">
          <div className="jt-step">
            <div className="jt-n">1</div>
            <strong>Upload 1 photo</strong>
            <p>A flat lay or phone snap, PNG/JPG/WebP up to 15&nbsp;MB. Add up to 5 per batch if you have variants.</p>
          </div>
          <div className="jt-step">
            <div className="jt-n">2</div>
            <strong>Pick the category</strong>
            <p>Ring, necklace, watch, bag, shoes… so the “in-use” scene puts your piece in the right place.</p>
          </div>
          <div className="jt-step">
            <div className="jt-n">3</div>
            <strong>Generate &amp; download ZIP</strong>
            <p>Get all 4 shots per photo, then grab one ZIP with everything — ready to upload to Etsy.</p>
          </div>
        </div>
      </section>

      <section className="jt-block lux-stage" aria-labelledby="workbench-title">
        <div className="lux-workbench" id="tool">
          <p className="lux-eyebrow">Atelier · Generate</p>
          <h2 id="workbench-title" className="lux-title">
            Compose your <em>four-shot</em> suite
          </h2>
          <p className="lux-sub">
            {left} — ivory workbench, same flow, same quota. Upload once, choose a look, take four Etsy-ready
            frames home.
          </p>

          {/* Elegant step bar: Upload → Atelier → Four shots (no bare spinner) */}
          <ol
            className="lux-steps"
            aria-label={running ? 'Rendering your studio set' : result ? 'Studio set ready' : 'How this run flows'}
            aria-busy={running}
          >
            {[
              { n: '01', t: files.length ? `${files.length} photo${files.length > 1 ? 's' : ''} ready` : 'Upload', d: 'Flat lay, up to 5' },
              { n: '02', t: running ? 'Atelier rendering' : 'Atelier', d: running ? 'Compositing originals' : 'Original pixels kept' },
              { n: '03', t: result ? 'Four shots ready' : 'Four shots', d: 'White · worn · scale · macro' },
            ].map((s, i) => {
              const active = running ? i <= 1 : result ? true : i === 0 && files.length > 0;
              const current = running ? i === 1 : !running && !result && i === 0;
              return (
                <li key={s.n} className={`lux-step${active ? ' on' : ''}${current ? ' now' : ''}`}>
                  <span className="lux-step-n">{s.n}</span>
                  <span className="lux-step-t">
                    <strong>{s.t}</strong>
                    <span>{s.d}</span>
                  </span>
                  {i < 2 && <span className="lux-step-line" aria-hidden="true" />}
                </li>
              );
            })}
          </ol>
          {running && (
            <div className="lux-progress" role="status" aria-label="Rendering in progress">
              <span />
            </div>
          )}

          <form
            aria-busy={running}
            onSubmit={(event) => {
              event.preventDefault();
              void run(files);
            }}
          >
            <fieldset disabled={running} className="lux-controls">
              {/* 1 · Large drag-drop upload card */}
              <p className="lux-label" id="upload-label">
                <span>01 — Upload</span> product flat photo · max 5
              </p>
              <div
                className={`lux-drop${dragOver ? ' over' : ''}${files.length ? ' filled' : ''}`}
                role="button"
                tabIndex={0}
                aria-labelledby="upload-label"
                aria-disabled={running}
                onClick={() => document.getElementById('studio-files')?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    document.getElementById('studio-files')?.click();
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const dt = e.dataTransfer;
                  if (dt?.files?.length) {
                    setError(dt.files.length > 5 ? 'Only the first five photos were selected.' : null);
                    setFiles(Array.from(dt.files).slice(0, 5));
                  }
                }}
              >
                <input
                  id="studio-files"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  hidden
                  onChange={(event) => pick(event.target.files)}
                />
                {previews.length ? (
                  <div className="lux-previews" aria-label="Upload previews">
                    {previews.map((src, index) => (
                      <figure key={src} className="lux-thumb">
                        <img src={src} alt={files[index]?.name ?? 'Upload preview'} />
                        <figcaption>{files[index]?.name?.slice(0, 18) ?? `Photo ${index + 1}`}</figcaption>
                      </figure>
                    ))}
                    <div className="lux-thumb lux-more">
                      <span>+</span>
                      <p>Drop to replace · click to browse</p>
                    </div>
                  </div>
                ) : (
                  <>
                    <span className="lux-drop-mark" aria-hidden="true">
                      ◇
                    </span>
                    <strong>Drop your flat lay here</strong>
                    <p>PNG · JPG · WebP, up to 15MB each — or click to browse. Phone snaps welcome.</p>
                    <span className="lux-drop-cta">Choose photos</span>
                  </>
                )}
              </div>
              {files.length > 0 && (
                <div className="lux-upload-row">
                  <span>
                    {files.length} selected · {files.map((f) => f.name).join(', ').slice(0, 60)}
                    {files.length > 1 || (files[0]?.name?.length ?? 0) > 60 ? '…' : ''}
                  </span>
                  <button type="button" className="lux-link" onClick={() => setFiles([])}>
                    Clear
                  </button>
                </div>
              )}

              {/* 2 · Lookbook horizontal category rail */}
              <p className="lux-label" id="category-label">
                <span>02 — Choose</span> your piece · lookbook swipe
              </p>
              <div className="lux-rail" role="group" aria-labelledby="category-label">
                {CATS.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={kind === value}
                    className={`lux-look${kind === value ? ' on' : ''}`}
                    onClick={() => {
                      setKind(value);
                      setTemplate(null);
                    }}
                  >
                    <img src={CAT_PREVIEW[value] ?? '/ring-flat.webp'} alt="" loading="lazy" aria-hidden="true" />
                    <strong>{label}</strong>
                    <span>{value === kind ? 'Selected' : TEMPLATES.find((t) => t.category === value)?.name ?? 'Atelier'}</span>
                  </button>
                ))}
              </div>

              {/* 3 · Template look rail */}
              <p className="lux-label" id="template-label">
                <span>03 — Style</span> template look · <span className="muted">optional, one tap applies</span>
              </p>
              <div className="lux-chips" role="group" aria-labelledby="template-label">
                <button
                  type="button"
                  aria-pressed={!template}
                  className={!template ? 'lux-chip on' : 'lux-chip'}
                  onClick={() => setTemplate(null)}
                >
                  Standard 4-shot
                </button>
                {TEMPLATES.filter((t) => t.category === kind)
                  .slice(0, 8)
                  .map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={template === t.id}
                      className={template === t.id ? 'lux-chip on' : 'lux-chip'}
                      onClick={() => setTemplate(t.id)}
                      title={t.blurb}
                    >
                      {t.name}
                    </button>
                  ))}
              </div>
              {template && (
                <p className="lux-note">
                  Look: <strong>{TEMPLATES.find((t) => t.id === template)?.name}</strong>{' '}
                  <button type="button" className="lux-link" onClick={() => setTemplate(null)}>
                    clear
                  </button>
                </p>
              )}

              <label className="lux-check">
                <input
                  type="checkbox"
                  checked={combo}
                  onChange={(event) => setCombo(event.target.checked)}
                />
                <span>
                  Pair as a full set — wear all uploads together <em>(needs 2+ photos, same batch)</em>
                </span>
              </label>
              {config.checkoutAvailable && session.data && (
                <label className="lux-check">
                  <input
                    type="checkbox"
                    checked={useCredits}
                    onChange={(event) => setUseCredits(event.target.checked)}
                  />
                  <span>
                    Use purchased credits · <strong>4 per product photo</strong>
                  </span>
                </label>
              )}

              {/* Thin-outline generate button */}
              <button type="submit" className="lux-generate" disabled={running || !files.length}>
                <span className="lux-gen-rule" aria-hidden="true" />
                {running ? 'Composing your four shots…' : useCredits ? `Generate · ${files.length * 4} credits` : 'Generate 4 shots'}
                <span className="lux-gen-rule" aria-hidden="true" />
              </button>
              <div className="lux-aux">
                <button type="button" className="lux-ghost" onClick={() => void loadSample()}>
                  Try a sample — no upload
                </button>
                <button
                  type="button"
                  className="lux-ghost"
                  disabled={!lastFiles.current.length || running}
                  onClick={() => void run(lastFiles.current)}
                >
                  Retry last batch
                </button>
              </div>
              {error && (
                <p className="lux-err" role="alert">
                  {error}
                </p>
              )}
              <p className="lux-note muted">
                {status
                  ? `Spent $${status.budget.totalCost.toFixed(2)} / $${status.budget.limit} · Free left: ${status.quota.left}/${status.quota.free}`
                  : 'Budget: …'}
              </p>
            </fieldset>
          </form>

          {result && (
            <div className="lux-results" id="results" aria-live="polite">
              <div className="lux-result-head">
                <div>
                  <p className="lux-eyebrow sm">Finished suite</p>
                  <h3>
                    Batch {result.batchId} · {result.kind}
                    {result.template ? ` · ${TEMPLATES.find((t) => t.id === result.template)?.name ?? result.template}` : ''} ·{' '}
                    {result.demo ? 'DEMO' : 'LIVE'}
                  </h3>
                </div>
                <a className="lux-zip" href={result.zipUrl}>
                  ↓ Download ZIP
                </a>
              </div>
              {result.combo?.requested && (
                <p className="lux-note muted">
                  {result.combo.rendered
                    ? 'Full-set look included below — all pieces worn together.'
                    : `Full-set look skipped: ${result.combo.error ?? 'needs 2+ separable photos'}.`}
                </p>
              )}
              {Boolean(result.images?.failed) && (
                <p className="lux-note muted">
                  Some images could not be generated.{' '}
                  {result.paid ? 'The ZIP contains the available files.' : 'Illustrated fallbacks are labeled below.'}
                </p>
              )}
              {result.writing?.copy && <p className="lux-note">{result.writing.copy}</p>}
              {result.items.map((item) => (
                <div className="lux-group" key={`${item.source}-${item.fileName}`}>
                  <h4>
                    <span>{item.source === 0 ? 'Full set' : `Source ${item.source}`}</span> · {item.fileName}
                  </h4>
                  {/* 4-shot horizontal filmstrip, swipe on mobile */}
                  <div className="lux-film" role="list" aria-label={`${item.fileName} four shots`}>
                    {item.outputs.map((output, idx) => (
                      <figure className="lux-frame" key={output.url} role="listitem">
                        <span className="lux-frame-n">{String(idx + 1).padStart(2, '0')}</span>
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
              <a className="lux-zip full" href={result.zipUrl}>
                ↓ Download full ZIP — ready for Etsy
              </a>
            </div>
          )}
          {/* Last-batch ZIP stays reachable even before a new result renders */}
          {!result && lastZip && (
            <a className="lux-zip ghost" href={lastZip}>
              ↓ Download ZIP of last batch
            </a>
          )}
        </div>
      </section>

      <section className="jt-block" id="templates" aria-labelledby="templates-heading">
        <p className="jt-kicker">Template library</p>
        <h2 id="templates-heading">20 ready looks. Press Recreate — no prompt needed.</h2>
        <p className="jt-secs">
          Pick a look, press <strong>Recreate</strong>. Your uploaded photo (or the sample) runs with that style
          automatically — same batch, same free quota. Ring on hand, necklace on neck, earrings on ear.
        </p>
        <div className="tool-chips" role="group" aria-label="Filter templates">
          {['all', 'ring', 'necklace', 'earrings'].map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={tplFilter === f}
              className={tplFilter === f ? 'chip on' : 'chip'}
              onClick={() => setTplFilter(f)}
            >
              {f === 'all' ? 'All 20' : f[0]?.toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
        <div className="jt-tpl-grid">
          {TEMPLATES.filter((t) => tplFilter === 'all' || t.category === tplFilter).map((t) => (
            <div className="jt-tpl" key={t.id}>
              <img src={t.preview} alt={`${t.name} preview`} loading="lazy" />
              <div className="jt-tpl-txt">
                <strong>{t.name}</strong>
                <p>
                  {t.category} · {t.blurb}
                </p>
                <button type="button" className="jt-btn small" disabled={running} onClick={() => void recreate(t.id, t.category)}>
                  Recreate
                </button>
              </div>
            </div>
          ))}
        </div>
        <p className="note">First 10 are live placeholders you can run today; the full 20 ship in this build.</p>
      </section>

      <section className="jt-block" id="free" aria-labelledby="free-heading">
        <p className="jt-kicker">Free allowance</p>
        <h2 id="free-heading">Start free. No login, no card.</h2>
        <p className="jt-secs">
          Every visitor gets <strong>3 free batches</strong> (tracked by a cookie on this browser). One batch =
          up to 5 photos in, 4 shots out per photo, plus a ZIP.
        </p>
        <div className="jt-free-grid">
          <div className="jt-f">
            <div className="jt-big">3</div>
            <p>
              <strong>Free batches</strong> per visitor. Enough to shoot your bestseller end-to-end and see the
              click difference.
            </p>
          </div>
          <div className="jt-f">
            <div className="jt-big">5 + 4</div>
            <p>
              <strong>Up to 5 photos</strong> per batch → <strong>4 shots each</strong>. White-bg, in-use, size,
              macro — 20 files max per run.
            </p>
          </div>
          <div className="jt-f">
            <div className="jt-big">ZIP</div>
            <p>
              <strong>One download</strong> with every original + every generated shot, named per batch. Upload
              straight to Etsy.
            </p>
          </div>
        </div>
        <p className="note">
          After your 3 free batches you’ll see a friendly limit message — clear cookies won’t help on shared
          machines; the counter is per browser. Server spend is capped so the demo stays alive for everyone.
        </p>
      </section>

      <section className="jt-block" id="faq" aria-labelledby="faq-heading">
        <p className="jt-kicker">FAQ</p>
        <h2 id="faq-heading">Seller questions, answered straight.</h2>
        <details open>
          <summary>Are the proportions true to my piece? (scale fidelity)</summary>
          <p>
            Yes — and we’re strict about it. The <strong>on-hand shot never redraws your product</strong>: we cut
            your original pixels out of the background and composite them onto a generated hand/scene, then run a
            pixel self-check (mean/max diff) that flags any mismatch. The <strong>size-compare shot keeps your
            product at its uploaded aspect ratio</strong> next to a coin and a millimeter ruler — but treat the
            ruler as a <em>relative reference</em>, not a certified measurement. For exact dimensions, always list
            your caliper-measured mm in the title and description.
          </p>
        </details>
        <details>
          <summary>Can I use these images commercially, on Etsy?</summary>
          <p>
            <strong>Yes — everything you upload and everything generated from it is yours to use
            commercially</strong>, including Etsy listings, your shop banner, and ads. We claim no ownership over
            your outputs. One caution: if your piece includes someone else’s trademarked charm or licensed artwork,
            you’re responsible for having the right to sell it — the tool doesn’t grant that.
          </p>
        </details>
        <details>
          <summary>What kind of input photo works best?</summary>
          <p>
            A straight-down flat lay on a plain light background, filling ~70% of the frame, in focus, no heavy
            filters. Phone photos are fine. For the cleanest on-hand composite, a separable background
            (white/light) helps the cutout; busy patterned backdrops may fall back to a demo render for that shot.
          </p>
        </details>
        <details>
          <summary>Does the AI ever “redesign” my jewelry?</summary>
          <p>
            Not in the on-hand shot — that’s the whole point of the composite path:{' '}
            <strong>original pixels in, original pixels out</strong>. If the cutout or the image API fails, that
            shot falls back to a labeled demo render and the response tells you which shots are generated vs demo,
            so you never mistake a mockup for a render.
          </p>
        </details>
        <details>
          <summary>What happens after my 3 free batches?</summary>
          <p>
            You’ll see “Free limit reached (3 batches per visitor).” There’s no paywall in this build — it simply
            stops to protect the shared server budget. Need more? Run your own copy: clone the repo, add your image
            key, and your quota resets on your machine.
          </p>
        </details>
        <details>
          <summary>What exactly do I download?</summary>
          <p>
            One ZIP per batch containing every source file plus all 4 shots per photo (white-bg, in-use, size
            compare, detail macro). Upload the white-bg as your Etsy cover, then the other three in order.
          </p>
        </details>
      </section>

      <section className="jt-block" id="limitations" aria-labelledby="limitations-heading">
        <p className="jt-kicker">Limitations</p>
        <h2 id="limitations-heading">Honest limits — read before you list.</h2>
        <div className="jt-steps">
          <div className="jt-step">
            <div className="jt-n">1</div>
            <strong>Not a measuring tool</strong>
            <p>Ruler and coin are relative references only. List your caliper-measured mm in the title.</p>
          </div>
          <div className="jt-step">
            <div className="jt-n">2</div>
            <strong>Thin chains can blur</strong>
            <p>Fine chains under ~1mm may soften or break up in the lifestyle shot. Check the zoom before publishing.</p>
          </div>
          <div className="jt-step">
            <div className="jt-n">3</div>
            <strong>Verify against the flat photo</strong>
            <p>Always compare each output with your original flat lay — stone count, shape and finish must match.</p>
          </div>
        </div>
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

      <p className="jt-foot">
        Keys stay on the server and are never committed. DEMO shots are local composites ($0); the on-hand shot
        uses a real image API only when configured. Failures are retryable; cost is tracked server-side with a
        hard cap.
      </p>
    </div>
  );
}
