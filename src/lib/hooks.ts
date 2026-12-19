import { useCallback, useEffect, useState } from 'react';

export type Route = 'upload' | 'review' | 'results';

function parseHash(hash: string): Route {
  if (hash === '#/review') return 'review';
  if (hash === '#/results') return 'results';
  return 'upload';
}

/** Hash routing so the browser back button moves between steps. */
export function useHashRoute(): [Route, (r: Route, replace?: boolean) => void] {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = useCallback((r: Route, replace = false) => {
    const hash = r === 'upload' ? '#/' : `#/${r}`;
    if (replace) window.history.replaceState(null, '', hash);
    else if (window.location.hash !== hash) window.history.pushState(null, '', hash);
    setRoute(r);
    window.scrollTo({ top: 0 });
  }, []);
  return [route, go];
}

const THEME_KEY = 'ibd-theme';

function readTheme(): 'light' | 'dark' {
  try {
    const v = window.localStorage.getItem(THEME_KEY);
    if (v === 'light' || v === 'dark') return v;
  } catch {
    /* storage unavailable */
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Theme preference only (no user data) is kept in localStorage. */
export function useTheme(): ['light' | 'dark', () => void] {
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* storage unavailable */
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))];
}
