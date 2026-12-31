import { MAX_DATA_ROWS, MAX_FIELD_LENGTH, MAX_FILE_BYTES } from './csv';

/**
 * Minimal .xlsx reader: turns the first non-empty sheet into CSV text, keeping the
 * spreadsheet row numbers. Values only: formulas, macros and links are never
 * evaluated. Hand-written scanners, no regular expressions; every size is capped
 * while unzipping, so a zip bomb stops early.
 */

export const MAX_UNZIPPED_BYTES = 60 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 1000;
const MAX_COLUMNS = 100;
const MAX_SHEET_ROW = 1_048_576;

export type XlsxResult = { ok: true; csv: string } | { ok: false; message: string };

class XlsxError extends Error {}

const DAMAGED = 'This is not a readable Excel (.xlsx) file. Download it again, or save it as CSV.';

interface Entry {
  method: number;
  encrypted: boolean;
  compressedSize: number;
  offset: number;
}

function readDirectory(bytes: Uint8Array): Map<string, Entry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 22 - 65535; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new XlsxError(DAMAGED);
  const count = view.getUint16(end + 10, true);
  if (count > MAX_ZIP_ENTRIES) throw new XlsxError(DAMAGED);
  let p = view.getUint32(end + 16, true);
  const names = new TextDecoder();
  const out = new Map<string, Entry>();
  for (let k = 0; k < count; k++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new XlsxError(DAMAGED);
    const nameLength = view.getUint16(p + 28, true);
    out.set(names.decode(bytes.subarray(p + 46, p + 46 + nameLength)), {
      encrypted: (view.getUint16(p + 8, true) & 1) === 1,
      method: view.getUint16(p + 10, true),
      compressedSize: view.getUint32(p + 20, true),
      offset: view.getUint32(p + 42, true),
    });
    p += 46 + nameLength + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return out;
}

/** Reads one zip entry as text. `budget` is shared by all entries of the file. */
async function readEntry(bytes: Uint8Array, e: Entry, budget: { left: number }): Promise<string> {
  if (e.encrypted) throw new XlsxError(DAMAGED);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(e.offset, true) !== 0x04034b50) throw new XlsxError(DAMAGED);
  const start = e.offset + 30 + view.getUint16(e.offset + 26, true) + view.getUint16(e.offset + 28, true);
  const raw = bytes.slice(start, start + e.compressedSize);
  if (e.method !== 0 && e.method !== 8) throw new XlsxError(DAMAGED);
  const plain = new Blob([raw]).stream();
  const reader = (e.method === 8 ? plain.pipeThrough(new DecompressionStream('deflate-raw')) : plain).getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    budget.left -= value.length;
    if (budget.left < 0) {
      await reader.cancel();
      throw new XlsxError('This Excel file is too large once unzipped. Export a shorter date range.');
    }
    parts.push(decoder.decode(value, { stream: true }));
  }
  parts.push(decoder.decode());
  return parts.join('');
}

interface Tag {
  /** Name without its namespace prefix. */
  name: string;
  attrs: string;
  close: boolean;
  selfClose: boolean;
  /** Text between the previous tag and this one (still entity-encoded). */
  text: string;
}

function* tags(xml: string): Generator<Tag> {
  let pos = 0;
  for (;;) {
    const lt = xml.indexOf('<', pos);
    if (lt < 0) return;
    const text = xml.slice(pos, lt);
    if (xml.startsWith('<!--', lt)) {
      const stop = xml.indexOf('-->', lt);
      if (stop < 0) return;
      pos = stop + 3;
      continue;
    }
    const gt = xml.indexOf('>', lt);
    if (gt < 0) return;
    pos = gt + 1;
    const close = xml[lt + 1] === '/';
    const selfClose = xml[gt - 1] === '/';
    const body = xml.slice(lt + (close ? 2 : 1), selfClose ? gt - 1 : gt);
    let n = 0;
    while (n < body.length && (body[n] as string) > ' ') n++;
    const full = body.slice(0, n);
    yield { name: full.slice(full.indexOf(':') + 1), attrs: body.slice(n), close, selfClose, text };
  }
}

function attr(attrs: string, name: string): string | null {
  const at = attrs.indexOf(` ${name}="`);
  if (at < 0) return null;
  const from = at + name.length + 3;
  const to = attrs.indexOf('"', from);
  return to < 0 ? null : attrs.slice(from, to);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  let out = '';
  let i = 0;
  while (i < s.length) {
    const semi = s[i] === '&' ? s.indexOf(';', i) : -1;
    if (semi > i && semi - i <= 10) {
      const name = s.slice(i + 1, semi);
      const code = name.startsWith('#x') ? parseInt(name.slice(2), 16) : name.startsWith('#') ? parseInt(name.slice(1), 10) : NaN;
      const known = Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : undefined;
      if (known !== undefined) {
        out += known;
        i = semi + 1;
        continue;
      }
    }
    out += s[i++];
  }
  return out;
}

function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  let cur = '';
  let phonetic = false;
  for (const t of tags(xml)) {
    if (t.name === 'si' && t.selfClose) out.push('');
    else if (t.name === 'si' && t.close) out.push(cur);
    else if (t.name === 'si') cur = '';
    else if (t.name === 'rPh') phonetic = !t.close;
    else if (t.name === 't' && t.close && !phonetic) cur += decodeEntities(t.text);
  }
  return out;
}

/** True for a number format such as "yyyy-mm-dd" (ignoring quoted text and [Red]-style codes). */
function isDateFormat(code: string): boolean {
  let quoted = false;
  let bracket = false;
  for (const ch of code.toLowerCase()) {
    if (ch === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (ch === '[') bracket = true;
    else if (ch === ']') bracket = false;
    else if (!bracket && (ch === 'y' || ch === 'd')) return true;
  }
  return false;
}

/** For each cell style index: does it show a date? */
function dateStyles(xml: string): boolean[] {
  const custom = new Map<string, boolean>();
  const out: boolean[] = [];
  let inCellXfs = false;
  for (const t of tags(xml)) {
    if (t.name === 'numFmt' && !t.close)
      custom.set(attr(t.attrs, 'numFmtId') ?? '', isDateFormat(decodeEntities(attr(t.attrs, 'formatCode') ?? '')));
    else if (t.name === 'cellXfs') inCellXfs = !t.close;
    else if (t.name === 'xf' && inCellXfs && !t.close) {
      const id = attr(t.attrs, 'numFmtId') ?? '0';
      const n = Number(id);
      out.push(custom.get(id) ?? ((n >= 14 && n <= 17) || n === 22));
    }
  }
  return out;
}

/** Excel day number → "YYYY-MM-DD", plus "THH:MM:SS" when there is a time of day. */
function serialToIso(serial: number, date1904: boolean): string | null {
  const days = serial + (date1904 ? 1462 : 0);
  if (!(days >= 61 && days < 2_958_466)) return null;
  const iso = new Date(Math.round((days - 25_569) * 86_400) * 1000).toISOString();
  return Number.isInteger(serial) ? iso.slice(0, 10) : iso.slice(0, 19);
}

function numberText(raw: string): string {
  const v = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(v)) return raw;
  return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(15)));
}

/** "C12" → 2 (zero-based column), or −1. */
function columnOf(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    if (ch < 'A' || ch > 'Z') break;
    n = n * 26 + (ch.charCodeAt(0) - 64);
    if (n > 100_000) break;
  }
  return n - 1;
}

function csvCell(value: string): string {
  let s = '';
  for (const ch of value.length > MAX_FIELD_LENGTH ? value.slice(0, MAX_FIELD_LENGTH) : value) s += ch === '\n' || ch === '\r' ? ' ' : ch;
  return s.includes(',') || s.includes('"') || s.includes(';') || s.includes('\t') ? `"${s.split('"').join('""')}"` : s;
}

function sheetToCsv(xml: string, strings: readonly string[], dates: readonly boolean[], date1904: boolean): string {
  const lines: string[] = [];
  let filled = 0;
  let rowNo = 0;
  let cells: string[] = [];
  let col = -1;
  let type = '';
  let style = 0;
  let raw = '';
  const store = () => {
    if (col < 0 || col >= MAX_COLUMNS) return;
    let v = raw;
    if (type === 's') v = strings[Number(raw)] ?? '';
    else if (type === '' || type === 'n') v = (dates[style] && raw !== '' ? serialToIso(Number(raw), date1904) : null) ?? numberText(raw);
    while (cells.length < col) cells.push('');
    cells[col] = v;
  };
  for (const t of tags(xml)) {
    if (t.name === 'row' && !t.close) {
      const next = Number(attr(t.attrs, 'r') ?? rowNo + 1);
      if (!Number.isInteger(next) || next <= rowNo || next > MAX_SHEET_ROW) throw new XlsxError(DAMAGED);
      rowNo = next;
      cells = [];
      col = -1;
    } else if (t.name === 'row') {
      if (cells.some((c) => c.trim() !== '')) {
        while (lines.length < rowNo - 1) lines.push('');
        lines.push(cells.map(csvCell).join(','));
        // Leave room for the client details above a broker's table; the CSV step enforces the exact limit.
        if (++filled > MAX_DATA_ROWS + 100) throw new XlsxError(`File has more than ${MAX_DATA_ROWS.toLocaleString('en-IN')} data rows.`);
      }
    } else if (t.name === 'c' && !t.close) {
      const ref = attr(t.attrs, 'r');
      col = ref === null ? col + 1 : columnOf(ref);
      type = attr(t.attrs, 't') ?? '';
      style = Number(attr(t.attrs, 's') ?? 0);
      raw = '';
    } else if (t.name === 'c') store();
    else if (t.close && (t.name === 'v' || t.name === 't')) raw += decodeEntities(t.text);
    else if (t.name === 'sheetData' && t.close) break;
  }
  return lines.join('\n');
}

export async function xlsxToCsv(bytes: Uint8Array): Promise<XlsxResult> {
  if (bytes.length === 0) return { ok: false, message: 'The file is empty.' };
  if (bytes.length > MAX_FILE_BYTES) return { ok: false, message: `File is larger than the ${MAX_FILE_BYTES / 1048576} MB limit.` };
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    return {
      ok: false,
      message:
        'This Excel file is password-protected or in the old .xls format. Open it in Excel or Google Sheets, then save it as .xlsx without a password.',
    };
  }
  try {
    const dir = readDirectory(bytes);
    const budget = { left: MAX_UNZIPPED_BYTES };
    const read = async (name: string) => {
      const e = dir.get(name);
      return e ? readEntry(bytes, e, budget) : '';
    };
    const workbook = await read('xl/workbook.xml');
    let date1904 = false;
    for (const t of tags(workbook)) {
      const flag = t.name === 'workbookPr' ? attr(t.attrs, 'date1904') : null;
      if (flag === '1' || flag === 'true') date1904 = true;
    }
    const strings = sharedStrings(await read('xl/sharedStrings.xml'));
    const dates = dateStyles(await read('xl/styles.xml'));
    const sheets = [...dir.keys()]
      .filter((n) => n.startsWith('xl/worksheets/') && n.endsWith('.xml'))
      .sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
    if (sheets.length === 0) throw new XlsxError(DAMAGED);
    for (const name of sheets) {
      const csv = sheetToCsv(await read(name), strings, dates, date1904);
      if (csv === '') continue;
      if (csv.length > MAX_FILE_BYTES) throw new XlsxError('This Excel file holds too much data. Export a shorter date range.');
      return { ok: true, csv };
    }
    return { ok: false, message: 'The Excel file has no data.' };
  } catch (e) {
    return { ok: false, message: e instanceof XlsxError ? e.message : DAMAGED };
  }
}
