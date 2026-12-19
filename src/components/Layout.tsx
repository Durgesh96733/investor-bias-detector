import type { ReactNode } from 'react';

export const DISCLAIMER = 'Educational tool. Not investment advice.';
export const REPO_URL = 'https://github.com/Durgesh96733/investor-bias-detector';

export function Layout({
  children,
  theme,
  onToggleTheme,
  onHome,
}: {
  children: ReactNode;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onHome: () => void;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only-focusable fixed top-2 left-2 z-50 rounded bg-white px-3 py-2 text-sm font-semibold text-teal-900 shadow"
      >
        Skip to content
      </a>
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <button
            type="button"
            onClick={onHome}
            className="flex min-h-11 items-center gap-2 rounded text-left font-bold"
            aria-label="Investor Bias Detector — home"
          >
            <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0" aria-hidden="true">
              <rect width="32" height="32" rx="7" className="fill-teal-700" />
              <path d="M7 22l6-7 4 4 8-10" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="text-base sm:text-lg">Investor Bias Detector</span>
          </button>
          <div className="no-print flex items-center gap-1">
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden min-h-11 items-center rounded px-3 text-sm font-medium text-slate-700 hover:underline sm:inline-flex dark:text-slate-300"
            >
              Source
            </a>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-pressed={theme === 'dark'}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
                {theme === 'dark' ? (
                  <>
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
                  </>
                ) : (
                  <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
                )}
              </svg>
            </button>
          </div>
        </div>
        <p
          role="note"
          className="border-t border-amber-200 bg-amber-50 px-4 py-1.5 text-center text-sm font-medium text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200"
        >
          {DISCLAIMER}
        </p>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 focus:outline-none sm:py-8">
        {children}
      </main>
      <footer className="border-t border-slate-200 px-4 py-6 text-center text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
        <p>{DISCLAIMER} Your files are processed only in this browser — nothing is uploaded, no cookies, no analytics.</p>
        <p className="mt-1">
          MIT licensed ·{' '}
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="underline">
            GitHub
          </a>
        </p>
      </footer>
    </div>
  );
}
