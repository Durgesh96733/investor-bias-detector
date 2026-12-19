import { decodeCsvBytes } from '../core/csv';
import { checkCsvFileMeta } from '../core/fileCheck';

export type ReadResult = { ok: true; text: string; name: string } | { ok: false; message: string };

/** zod-check name and size before reading, then sniff the content and decode strict UTF-8. */
export async function readCsvFile(file: File): Promise<ReadResult> {
  const meta = checkCsvFileMeta(file.name, file.size);
  if (!meta.ok) return meta;
  const name = file.name.length > 120 ? `${file.name.slice(0, 117)}…` : file.name;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const r = decodeCsvBytes(bytes);
  return r.ok ? { ok: true, text: r.text, name } : { ok: false, message: `“${name}”: ${r.message}` };
}
