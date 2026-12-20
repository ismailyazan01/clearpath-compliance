// Past decisions imported from the Excel era. The records are large and read-only, so they live
// in this browser's IndexedDB rather than with the review state (which keeps only what was
// imported, when and by whom). In production they would be a database table.

import { useSyncExternalStore } from 'react';
import { HistoryFileError, parseHistoryFile, type HistoryRecord } from '../../src/review/history.js';
import { importHistory, SYSTEM } from '../../src/review/workflow.js';
import { act, getState, onReset, subscribe as onState } from './store';

export type HistoryStatus = 'loading' | 'ready' | 'empty' | 'missing';

let records: HistoryRecord[] = [];
let status: HistoryStatus = 'loading';
let loadedFor: string | undefined;
let warning = '';
/** True while this tab is importing, so its own state change isn't mistaken for another tab's import. */
let importing = false;
const listeners = new Set<() => void>();
let version = 0;
const emit = () => { version++; for (const l of listeners) l(); };

const DB = 'clearpath-review-demo';
const STORE = 'history';

function db(): Promise<IDBDatabase | undefined> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch { resolve(undefined); }
  });
}

async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const d = await db();
  if (!d) return undefined;
  return new Promise((resolve) => {
    try {
      const req = fn(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch { resolve(undefined); }
  });
}

type Saved = { importedAt: string; records: HistoryRecord[] };
const load = () => idb<Saved | undefined>('readonly', (s) => s.get('records'));
const save = (v: Saved) => idb('readwrite', (s) => s.put(v, 'records'));
const clear = () => idb('readwrite', (s) => s.delete('records'));

export function useHistory() {
  useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => version);
  return { records, status, warning };
}

/** Validates a history file and imports it: the review state records it, this browser keeps the records. */
export async function importHistoryText(text: string, actorId: string): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  let file;
  try { file = parseHistoryFile(text); } catch (e) { return { ok: false, error: e instanceof HistoryFileError ? e.message : `Couldn't read the file: ${(e as Error).message}` }; }
  importing = true;
  try {
    const r = act((s, c) => importHistory(s, c, actorId, file));
    if (!r.ok) return r;
    records = file.records;
    status = 'ready';
    loadedFor = getState().history?.importedAt;
    const ok = await save({ importedAt: loadedFor!, records });
    warning = ok === undefined ? 'This browser would not store the history; it lasts until you close the tab.' : '';
    emit();
    return { ok: true, count: records.length };
  } finally { importing = false; }
}

/** The demo's own synthetic history, served next to the app. Opened from a file, the browser blocks this; import it by hand then. */
async function loadDemo() {
  if (!/^https?:$/.test(window.location.protocol)) { status = 'empty'; emit(); return; }
  try {
    const res = await fetch('./demo-history.json');
    if (!res.ok) throw new Error(String(res.status));
    const r = await importHistoryText(await res.text(), SYSTEM);
    if (!r.ok) { status = 'empty'; emit(); }
  } catch { status = 'empty'; emit(); }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `waitForSave`: another tab just imported, and may still be writing the records. */
async function refresh(waitForSave = false) {
  const meta = getState().history;
  let saved = await load();
  for (let i = 0; waitForSave && meta && saved?.importedAt !== meta.importedAt && i < 10; i++) { await pause(300); saved = await load(); }
  if (meta && saved && saved.importedAt === meta.importedAt) { records = saved.records; status = 'ready'; loadedFor = meta.importedAt; emit(); return; }
  if (meta && !meta.synthetic) { records = []; status = 'missing'; loadedFor = meta.importedAt; emit(); return; }
  records = [];
  await loadDemo();
}

export function startHistory() {
  void refresh();
  // Another tab imported history: load the new records.
  onState(() => { const m = getState().history; if (!importing && m && m.importedAt !== loadedFor && status !== 'loading') { status = 'loading'; emit(); void refresh(true); } });
  onReset(() => { records = []; status = 'loading'; loadedFor = undefined; emit(); void clear().then(loadDemo); });
}
