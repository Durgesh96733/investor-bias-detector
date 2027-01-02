import { decodeCsvBytes } from '../core/csv';
import { checkCsvFileMeta, isXlsxName, type UploadKind } from '../core/fileCheck';
import { xlsxToCsv } from '../core/xlsx';

export type ReadResult = { ok: true; text: string; name: string } | { ok: false; message: string };

/** zod-check name and size before reading, then sniff the content and decode strict UTF-8 (Excel files become CSV text). */
export async function readCsvFile(file: File, kind: UploadKind = 'csv'): Promise<ReadResult> {
  const meta = checkCsvFileMeta(file.name, file.size, kind);
  if (!meta.ok) return meta;
  const name = file.name.length > 120 ? `${file.name.slice(0, 117)}…` : file.name;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isXlsxName(file.name)) {
    const x = await xlsxToCsv(bytes);
    return x.ok ? { ok: true, text: x.csv, name } : { ok: false, message: `“${name}”: ${x.message}` };
  }
  const r = decodeCsvBytes(bytes);
  return r.ok ? { ok: true, text: r.text, name } : { ok: false, message: `“${name}”: ${r.message}` };
}
