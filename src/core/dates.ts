import { addDays, differenceInCalendarDays, format, isValid, parse } from 'date-fns';

/**
 * Calendar dates are handled as local `YYYY-MM-DD` strings. Comparisons are
 * lexicographic on the string; arithmetic goes through date-fns on local dates,
 * never through raw `Date` timezone math.
 */

const REF = new Date(2000, 0, 1);
const FMT = 'yyyy-MM-dd';

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

/** Strict YYYY-MM-DD check that also rejects impossible dates like 2023-02-31. */
export function isIsoDate(s: string): boolean {
  if (s.length !== 10 || s[4] !== '-' || s[7] !== '-') return false;
  for (let i = 0; i < 10; i++) {
    if (i === 4 || i === 7) continue;
    if (!isDigit(s.charCodeAt(i))) return false;
  }
  const d = parse(s, FMT, REF);
  return isValid(d) && format(d, FMT) === s;
}

function toLocal(s: string): Date {
  return parse(s, FMT, REF);
}

/** Calendar days from `a` to `b` (b − a). */
export function daysBetween(a: string, b: string): number {
  return differenceInCalendarDays(toLocal(b), toLocal(a));
}

export function addCalendarDays(s: string, n: number): string {
  return format(addDays(toLocal(s), n), FMT);
}

export function isWeekendIso(s: string): boolean {
  const day = toLocal(s).getDay();
  return day === 0 || day === 6;
}

/** Today's local calendar date. */
export function todayLocal(now: Date = new Date()): string {
  return format(now, FMT);
}
