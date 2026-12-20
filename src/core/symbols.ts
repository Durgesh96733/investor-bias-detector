/** Symbol normalization: uppercase, trim, strip .NS / .BO exchange suffixes. */

export const INDEX_SYMBOL = 'NIFTY50';
export const MAX_SYMBOL_LENGTH = 20;

export function normalizeSymbol(raw: string): string {
  let s = raw.trim().toUpperCase();
  if (s.length > 40) return s; // validated (and rejected) later; avoid work on huge input
  if (s.endsWith('.NS') || s.endsWith('.BO')) s = s.slice(0, -3);
  return s.trim();
}

/**
 * File name for a symbol's price JSON. '&' (as in M&M) is not URL-safe on static
 * hosts, so it maps to '_' (never used in NSE symbols, so the mapping is one-to-one).
 */
export function priceFileName(symbol: string): string {
  return `${symbol.split('&').join('_')}.json`;
}

/** NSE symbols: A–Z, 0–9, '&' and '-' (e.g. M&M, BAJAJ-AUTO). Checked without regex. */
export function isValidSymbol(s: string): boolean {
  if (s.length === 0 || s.length > MAX_SYMBOL_LENGTH) return false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ok = (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 38 || c === 45;
    if (!ok) return false;
  }
  return true;
}
