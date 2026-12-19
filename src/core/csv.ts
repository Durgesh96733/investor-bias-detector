/**
 * Small RFC 4180-style CSV reader and writer. Hand-written state machine:
 * no regular expressions, so it is ReDoS-safe by construction. Input length is
 * capped before any work happens.
 */

export const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_DATA_ROWS = 50_000;
export const MAX_FIELD_LENGTH = 256;

export type Delimiter = ',' | ';' | '\t';

export interface CsvRecord {
  /** 1-based spreadsheet row where this record starts (header = 1). */
  row: number;
  cells: string[];
}

export interface CsvTable {
  delimiter: Delimiter;
  header: string[];
  records: CsvRecord[];
}

export type CsvResult = { ok: true; table: CsvTable } | { ok: false; row: number | null; message: string };

export interface CsvLimits {
  maxChars?: number;
  maxRows?: number;
  maxFieldLength?: number;
}

/** Pick the delimiter that appears most often (outside quotes) in the first line. */
export function detectDelimiter(text: string): Delimiter {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (let i = 0; i < text.length && i < 4096; i++) {
    const ch = text[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === '\n' || ch === '\r')) break;
    else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) counts[ch]++;
  }
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
  return ',';
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function parseCsv(input: string, limits: CsvLimits = {}): CsvResult {
  const maxChars = limits.maxChars ?? MAX_FILE_BYTES;
  const maxRows = limits.maxRows ?? MAX_DATA_ROWS;
  const maxField = limits.maxFieldLength ?? MAX_FIELD_LENGTH;
  if (input.length > maxChars) {
    return { ok: false, row: null, message: `File is larger than the ${Math.round(maxChars / 1048576)} MB limit.` };
  }
  const text = stripBom(input);
  const delimiter = detectDelimiter(text);

  const all: CsvRecord[] = [];
  let cells: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldWasQuoted = false;
  let line = 1;
  let recordStart = 1;
  let i = 0;
  const n = text.length;

  const pushField = (): string | null => {
    if (field.length > maxField) return `A value is longer than ${maxField} characters.`;
    cells.push(fieldWasQuoted ? field : field.trim());
    field = '';
    fieldWasQuoted = false;
    return null;
  };
  const pushRecord = (): string | null => {
    const blank = cells.length === 1 && cells[0] === '' && !fieldWasQuoted;
    if (!blank) {
      all.push({ row: recordStart, cells });
      if (all.length > maxRows + 1) return `File has more than ${maxRows.toLocaleString('en-IN')} data rows.`;
    }
    cells = [];
    return null;
  };

  while (i < n) {
    const ch = text[i] as string;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      if (ch === '\n') line++;
      else if (ch === '\r' && text[i + 1] !== '\n') line++;
      field += ch;
      if (field.length > maxField) {
        return { ok: false, row: recordStart, message: `Row ${recordStart}: a value is longer than ${maxField} characters.` };
      }
      i++;
      continue;
    }
    if (ch === '"') {
      if (field.trim() !== '') {
        return { ok: false, row: recordStart, message: `Row ${recordStart}: stray quote character inside a value.` };
      }
      field = '';
      inQuotes = true;
      fieldWasQuoted = true;
      i++;
      continue;
    }
    if (ch === delimiter) {
      const err = pushField();
      if (err) return { ok: false, row: recordStart, message: `Row ${recordStart}: ${err}` };
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      const err = pushField() ?? pushRecord();
      if (err) return { ok: false, row: recordStart, message: err };
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
      line++;
      recordStart = line;
      continue;
    }
    if (fieldWasQuoted && ch !== ' ' && ch !== '\t') {
      return { ok: false, row: recordStart, message: `Row ${recordStart}: unexpected text after a closing quote.` };
    }
    if (!fieldWasQuoted) field += ch;
    if (field.length > maxField) {
      return { ok: false, row: recordStart, message: `Row ${recordStart}: a value is longer than ${maxField} characters.` };
    }
    i++;
  }
  if (inQuotes) return { ok: false, row: recordStart, message: `Row ${recordStart}: a quoted value is never closed.` };
  if (field !== '' || cells.length > 0 || fieldWasQuoted) {
    const err = pushField() ?? pushRecord();
    if (err) return { ok: false, row: recordStart, message: err };
  }

  const headerRec = all[0];
  if (!headerRec) return { ok: false, row: null, message: 'The file is empty.' };
  return {
    ok: true,
    table: {
      delimiter,
      header: headerRec.cells.map((h) => h.trim().toLowerCase()),
      records: all.slice(1),
    },
  };
}

/**
 * Strict decimal parser: optional sign, digits, one decimal separator.
 * Rejects exponents, NaN, Infinity, thousands separators and anything else.
 * Returns null when the text is not a plain number.
 */
export function parseDecimal(raw: string, allowDecimalComma = false): number | null {
  const s = raw.trim();
  if (s.length === 0 || s.length > 30) return null;
  let i = 0;
  if (s[0] === '+' || s[0] === '-') i = 1;
  let digits = 0;
  let seps = 0;
  let out = s[0] === '-' ? '-' : '';
  for (; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 48 && c <= 57) {
      digits++;
      out += s[i];
    } else if (s[i] === '.' || (allowDecimalComma && s[i] === ',')) {
      seps++;
      if (seps > 1) return null;
      out += '.';
    } else {
      return null;
    }
  }
  if (digits === 0) return null;
  const v = Number(out);
  return Number.isFinite(v) ? v : null;
}

/** Detect files that are clearly not text (zip/xlsx, pdf, images, NUL bytes). */
export function looksBinary(bytes: Uint8Array): boolean {
  const b0 = bytes[0];
  const b1 = bytes[1];
  if (b0 === 0x50 && b1 === 0x4b) return true; // PK — zip / xlsx / docx
  if (b0 === 0x25 && b1 === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return true; // %PDF
  if (b0 === 0x89 && b1 === 0x50) return true; // PNG
  if (b0 === 0xff && b1 === 0xd8) return true; // JPEG
  if (b0 === 0xd0 && b1 === 0xcf) return true; // legacy .xls (OLE)
  const len = Math.min(bytes.length, 8192);
  let control = 0;
  for (let i = 0; i < len; i++) {
    const b = bytes[i] as number;
    if (b === 0) return true;
    if (b < 9 || (b > 13 && b < 32)) control++;
  }
  return len > 0 && control / len > 0.05;
}

export type DecodeResult = { ok: true; text: string } | { ok: false; message: string };

/** Validate size, sniff binary content and decode strict UTF-8. */
export function decodeCsvBytes(bytes: Uint8Array, maxBytes = MAX_FILE_BYTES): DecodeResult {
  if (bytes.length === 0) return { ok: false, message: 'The file is empty.' };
  if (bytes.length > maxBytes) {
    return { ok: false, message: `File is larger than the ${Math.round(maxBytes / 1048576)} MB limit.` };
  }
  if (looksBinary(bytes)) {
    return { ok: false, message: 'This does not look like a CSV text file (it may be an Excel or other binary file renamed to .csv).' };
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { ok: true, text };
  } catch {
    return { ok: false, message: 'The file is not valid UTF-8 text. Save it as "CSV UTF-8" and try again.' };
  }
}

export function hasCsvExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.csv') || lower.endsWith('.txt');
}

const DANGEROUS_PREFIX = new Set(['=', '+', '-', '@', '\t', '\r']);

/** CSV formula-injection guard: prefix risky cells with a single quote. */
export function escapeFormula(value: string): string {
  return value.length > 0 && DANGEROUS_PREFIX.has(value[0] as string) ? `'${value}` : value;
}

function quoteCell(value: string): string {
  const safe = escapeFormula(value);
  let needs = false;
  for (const ch of safe) {
    if (ch === ',' || ch === '"' || ch === '\n' || ch === '\r') {
      needs = true;
      break;
    }
  }
  return needs ? `"${safe.split('"').join('""')}"` : safe;
}

export type CsvCell = string | number | boolean | null;

/** Serialize rows to CSV. Every cell passes through the formula-injection guard. */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const fmt = (c: CsvCell): string => (c === null ? '' : typeof c === 'number' ? (Number.isFinite(c) ? String(c) : '') : String(c));
  const lines = [header.map((h) => quoteCell(h)).join(',')];
  for (const r of rows) lines.push(r.map((c) => quoteCell(fmt(c))).join(','));
  return lines.join('\r\n') + '\r\n';
}
