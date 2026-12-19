import type { z } from 'zod';

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
export const MAX_JSON_CHARS = 5 * 1024 * 1024;

export type SafeJsonResult<T> = { ok: true; value: T } | { ok: false; message: string };

/** Recursively reject objects carrying prototype-pollution keys. */
export function findForbiddenKey(value: unknown, depth = 0): string | null {
  if (depth > 64) return '(nesting too deep)';
  if (Array.isArray(value)) {
    for (const v of value) {
      const k = findForbiddenKey(v, depth + 1);
      if (k) return k;
    }
    return null;
  }
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      if (FORBIDDEN.has(key)) return key;
      const k = findForbiddenKey((value as Record<string, unknown>)[key], depth + 1);
      if (k) return k;
    }
  }
  return null;
}

/**
 * JSON.parse → forbidden-key scan → zod schema. The returned value is a fresh
 * object produced by zod; it is never merged into existing objects.
 */
export function safeParseJson<T>(text: string, schema: z.ZodType<T>, maxChars = MAX_JSON_CHARS): SafeJsonResult<T> {
  if (text.length > maxChars) return { ok: false, message: 'JSON file is too large.' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, message: 'File is not valid JSON.' };
  }
  const bad = findForbiddenKey(raw);
  if (bad) return { ok: false, message: `JSON contains a forbidden key: ${bad}.` };
  const r = schema.safeParse(raw);
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first && first.path.length > 0 ? ` at ${first.path.join('.')}` : '';
    return { ok: false, message: `JSON does not match the expected format${where}: ${first?.message ?? 'invalid'}.` };
  }
  return { ok: true, value: r.data };
}
