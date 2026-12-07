// Text-LLM client (OpenAI-compatible). Writes 4 scene prompts + one EN line per batch.
// Server only. Failure never breaks generation (static fallback keeps the flow clickable).

import { fallbackScenes, type Scene, type StudioCategory } from './categories.server';

const LLM_BASE = (process.env.OPENAI_BASE_URL || '').replace(/\/+$/, '');
const LLM_KEY = process.env.OPENAI_API_KEY || '';
export const LLM_MODEL = process.env.LLM_MODEL || 'gpt-6-sol';
export const LLM_COST_PER_CALL = parseFloat(process.env.LLM_COST_PER_CALL || '0.01');

export function llmConfigured(): boolean {
  return Boolean(
    (process.env.OPENAI_BASE_URL || '').trim() && (process.env.OPENAI_API_KEY || '').trim(),
  );
}

export interface ScenePack {
  scenes: Scene[];
  copy: string;
  llm: boolean;
  model?: string;
  llmError?: string;
}

export async function llmScenePack(kind: StudioCategory): Promise<ScenePack> {
  const fallback: ScenePack = {
    scenes: fallbackScenes(kind),
    copy: 'Four studio shots from one flat photo.',
    llm: false,
  };
  if (!llmConfigured()) return fallback;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30000);
  try {
    const sys =
      'You are a product photography director. Reply with JSON only: {"scenes":[{"kind":"white|use|scale|detail","title":"<=6 words","sub":"<=10 words","prompt":"one sentence image prompt"}],"copy":"one sentence EN product line <=20 words"}. Exactly 4 scenes, kinds in this order: white, use, scale, detail.';
    const r = await fetch(`${LLM_BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${LLM_KEY}` },
      body: JSON.stringify({
        model: LLM_MODEL,
        messages: [
          { role: 'system', content: sys },
          {
            role: 'user',
            content: `Product category: ${kind}. Shot plan: white packshot, in-use/lifestyle, size compare, detail macro. Flat lay photo, studio lighting.`,
          },
        ],
        max_tokens: 500,
        temperature: 0.7,
      }),
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error(`LLM HTTP ${r.status}`);
    const j = (await r.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      model?: string;
    };
    const text = (j.choices?.[0]?.message?.content || '').trim();
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('no JSON in LLM reply');
    const p = JSON.parse(m[0]) as { scenes?: Scene[]; copy?: string };
    if (!Array.isArray(p.scenes) || p.scenes.length !== 4) throw new Error('bad scenes');
    return {
      scenes: p.scenes,
      copy: String(p.copy || fallback.copy),
      llm: true,
      model: j.model || LLM_MODEL,
    };
  } catch (e) {
    return { ...fallback, llmError: String((e as Error).message || e) };
  } finally {
    clearTimeout(t);
  }
}
