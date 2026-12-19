import { MAX_FILE_BYTES, decodeCsvBytes, hasCsvExtension } from '../core/csv';

export type ReadResult = { ok: true; text: string; name: string } | { ok: false; message: string };

/** Check extension and size before reading, then sniff and decode strict UTF-8. */
export async function readCsvFile(file: File): Promise<ReadResult> {
  const name = file.name.length > 120 ? `${file.name.slice(0, 117)}…` : file.name;
  if (!hasCsvExtension(file.name)) return { ok: false, message: `“${name}” is not a .csv file.` };
  if (file.size === 0) return { ok: false, message: `“${name}” is empty.` };
  if (file.size > MAX_FILE_BYTES) return { ok: false, message: `“${name}” is ${(file.size / 1048576).toFixed(1)} MB; the limit is 5 MB.` };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const r = decodeCsvBytes(bytes);
  return r.ok ? { ok: true, text: r.text, name } : { ok: false, message: `“${name}”: ${r.message}` };
}
