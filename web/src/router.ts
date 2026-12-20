import { useEffect, useState } from 'react';
import type { User } from '../../src/review/model.js';

export function useRoute(): string[] {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => { setHash(window.location.hash); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
}

/** The hash as of the last navigation: changes when the person goes somewhere, not when a page rewrites its own query with replaceState. */
export function useHashKey(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

/** Keeps a page's filters in its link, so the view can be bookmarked or shared, without a navigation. */
export function replaceQuery(path: string, params: Record<string, string | undefined>) {
  const q = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1])).toString();
  const next = `#${path}${q ? `?${q}` : ''}`;
  if (next !== window.location.hash) window.history.replaceState(window.history.state, '', next);
}

export function query(): URLSearchParams {
  return new URLSearchParams(window.location.hash.split('?')[1] ?? '');
}

export const go = (path: string) => { window.location.hash = path; };
export const href = (path: string) => `#${path}`;

/** Each person's start page. */
export function home(me?: User): string {
  if (!me) return '/start';
  if (me.role === 'lead' || me.role === 'reviewer' || me.role === 'legal') return '/queue';
  return '/mine';
}
