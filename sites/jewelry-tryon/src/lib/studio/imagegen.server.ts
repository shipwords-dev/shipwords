// Image-generation client (OpenAI-compatible /v1/images/generations, gpt-image-2.5 default).
// Keys come only from env, never committed. The original upload is passed as a
// reference image so the model keeps the product's shape, color and detail.
// Server only.

const IMG_BASE = (process.env.GPT_IMAGE_BASEURL || '').replace(/\/+$/, '');
const IMG_KEY = process.env.GPT_IMAGE_API_KEY || '';
export const IMG_MODEL = process.env.GPT_IMAGE_MODEL || 'gpt-image-2.5';
export const IMG_SIZE = process.env.GPT_IMAGE_SIZE || '1024x1024';

export function imageConfigured(): boolean {
  return Boolean(
    (process.env.GPT_IMAGE_BASEURL || '').trim() && (process.env.GPT_IMAGE_API_KEY || '').trim(),
  );
}

async function download(url: string, signal: AbortSignal): Promise<{ buf: Buffer; mime: string }> {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`image download HTTP ${r.status}`);
  const ct = r.headers.get('content-type') || 'image/png';
  return { buf: Buffer.from(await r.arrayBuffer()), mime: ct };
}

export interface GeneratedImage {
  buf: Buffer;
  mime: string;
  model: string;
}

/**
 * Generate one image. `reference` is the original upload (data URL or raw buffer):
 * sent as reference_image so the product stays recognizable. Throws on failure
 * so callers can fall back to the DEMO composite.
 */
export async function generateImage(opts: {
  prompt: string;
  reference?: { dataUrl: string } | { buf: Buffer; mime: string };
  size?: string;
  timeoutMs?: number;
}): Promise<GeneratedImage> {
  const { prompt, reference, size = IMG_SIZE, timeoutMs = 120000 } = opts;
  if (!imageConfigured()) throw new Error('image API not configured');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const body: Record<string, unknown> = { model: IMG_MODEL, prompt, n: 1, size };
    if (reference) {
      const ref =
        'dataUrl' in reference
          ? reference.dataUrl
          : `data:${reference.mime};base64,${reference.buf.toString('base64')}`;
      body.reference_image = [ref];
    }
    const r = await fetch(`${IMG_BASE}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${IMG_KEY}` },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`image HTTP ${r.status}: ${text.slice(0, 300)}`);
    let j: { data?: Array<{ b64_json?: string; url?: string }>; model?: string };
    try {
      j = JSON.parse(text);
    } catch {
      throw new Error(`image non-JSON reply: ${text.slice(0, 200)}`);
    }
    const item = (j.data && j.data[0]) || {};
    if (item.b64_json) {
      return { buf: Buffer.from(item.b64_json, 'base64'), mime: 'image/png', model: j.model || IMG_MODEL };
    }
    if (item.url) {
      const d = await download(item.url, ctrl.signal);
      return { ...d, model: j.model || IMG_MODEL };
    }
    throw new Error('image reply missing b64_json/url');
  } finally {
    clearTimeout(t);
  }
}
