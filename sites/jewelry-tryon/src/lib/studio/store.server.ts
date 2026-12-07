// Studio storage + quota + budget (ported 1:1 from the verified jewelry-tryon build).
// Single-instance JSON stores under STUDIO_DATA_DIR (default ./.data/studio, kept on
// the files volume in compose.yaml). Use Redis/DB for multi-instance. Server only.

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const STUDIO_DIR =
  process.env.STUDIO_DATA_DIR || path.join(process.cwd(), '.data', 'studio');
export const RESULT_DIR = path.join(STUDIO_DIR, 'results');
export const USAGE_FILE = path.join(STUDIO_DIR, 'usage.json');
export const VISITOR_FILE = path.join(STUDIO_DIR, 'visitors.json');

export const BUDGET_LIMIT = parseFloat(process.env.BUDGET_LIMIT || '15');
export const FREE_PER_VISITOR = parseInt(process.env.FREE_PER_VISITOR || '3', 10);
export const COST_PER_IMAGE = parseFloat(process.env.COST_PER_IMAGE || '0.08');
export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

export const REAL_IMAGE_KINDS = (process.env.REAL_IMAGE_KINDS || 'use')
  .split(',')
  .map((x) => x.trim())
  .filter(Boolean);

for (const d of [STUDIO_DIR, RESULT_DIR]) fs.mkdirSync(d, { recursive: true });

export function readJson<T>(f: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(f: string, obj: unknown): void {
  fs.writeFileSync(f, JSON.stringify(obj, null, 2));
}

export function parseCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  const header = req.headers.get('cookie') || '';
  for (const p of header.split(';')) {
    const i = p.indexOf('=');
    if (i > -1) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  }
  return out;
}

export function visitorIdOf(req: Request): { id: string; fresh: boolean } {
  const c = parseCookies(req);
  if (c.studio_visitor) return { id: c.studio_visitor, fresh: false };
  return { id: randomUUID(), fresh: true };
}

export function withVisitorCookie(res: Response, id: string): Response {
  res.headers.append(
    'Set-Cookie',
    `studio_visitor=${encodeURIComponent(id)}; Path=/; Max-Age=31536000; SameSite=Lax`,
  );
  return res;
}

export function getUsage(): { totalCost: number; calls: number } {
  return readJson(USAGE_FILE, { totalCost: 0, calls: 0 });
}

export function getVisitors(): Record<string, number> {
  return readJson<Record<string, number>>(VISITOR_FILE, {});
}

export function jsonWithVisitor(data: unknown, visitorId: string, fresh: boolean): Response {
  const res = Response.json(data);
  if (fresh) withVisitorCookie(res, visitorId);
  return res;
}

export function testHookEnabled(): boolean {
  return process.env.ALLOW_TEST_HOOK === '1';
}
