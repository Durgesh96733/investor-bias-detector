import { z } from 'zod';
import { MAX_FILE_BYTES } from './csv';

/** Metadata check for an uploaded file, run before any byte is read. */
export const csvFileMetaSchema = z.object({
  name: z
    .string()
    .min(1, 'has no name')
    .max(255, 'has a name that is too long')
    .refine((n) => {
      const lower = n.toLowerCase();
      return lower.endsWith('.csv') || lower.endsWith('.txt');
    }, 'is not a .csv file'),
  size: z
    .number()
    .int()
    .min(1, 'is empty')
    .max(MAX_FILE_BYTES, `is larger than the ${MAX_FILE_BYTES / 1048576} MB limit`),
});

export type FileMetaResult = { ok: true } | { ok: false; message: string };

export function checkCsvFileMeta(name: string, size: number): FileMetaResult {
  const r = csvFileMetaSchema.safeParse({ name, size });
  if (r.success) return { ok: true };
  const shown = name.length > 120 ? `${name.slice(0, 117)}…` : name;
  return { ok: false, message: `“${shown}” ${r.error.issues[0]?.message ?? 'is invalid'}.` };
}
