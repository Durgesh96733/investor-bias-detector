import { useId, useRef, useState, type DragEvent } from 'react';
import type { UploadKind } from '../core/fileCheck';
import { readCsvFile } from '../lib/readFile';

interface Props {
  label: string;
  hint: string;
  disabled?: boolean;
  compact?: boolean;
  testId: string;
  kind?: UploadKind;
  onFile: (text: string, name: string) => void;
}

/** Drag-and-drop + file picker. The real <input type=file> stays keyboard and screen-reader accessible. */
export function Uploader({ label, hint, disabled, compact, testId, kind = 'csv', onFile }: Props) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handle(files: FileList | null) {
    setError(null);
    const file = files?.[0];
    if (!file) return;
    if (files && files.length > 1) {
      setError('Please choose one file at a time.');
      return;
    }
    setBusy(true);
    try {
      const r = await readCsvFile(file, kind);
      if (r.ok) onFile(r.text, r.name);
      else setError(r.message);
    } catch {
      setError('The file could not be read.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDrag(false);
    if (!disabled) void handle(e.dataTransfer.files);
  }

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        className={`relative rounded-xl border-2 border-dashed text-center transition-colors ${compact ? 'p-4' : 'p-6 sm:p-10'} ${
          drag ? 'border-teal-600 bg-teal-50 dark:bg-teal-950' : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900'
        }`}
      >
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept={kind === 'csv' ? '.csv,.txt,text/csv' : '.csv,.txt,text/csv,.xlsx'}
          className="peer sr-only"
          disabled={disabled || busy}
          data-testid={testId}
          aria-describedby={`${id}-hint${error ? ` ${id}-err` : ''}`}
          onChange={(e) => void handle(e.target.files)}
        />
        <label
          htmlFor={id}
          className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-teal-600 peer-disabled:cursor-not-allowed peer-disabled:bg-slate-400 hover:bg-teal-800 dark:bg-teal-600"
        >
          {busy ? 'Reading…' : label}
        </label>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">or drag and drop it here</p>
        <p id={`${id}-hint`} className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          {hint}
        </p>
      </div>
      {error && (
        <p id={`${id}-err`} role="alert" className="mt-2 text-sm font-medium text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}
