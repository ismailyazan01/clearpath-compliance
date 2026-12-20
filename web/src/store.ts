// App state: the review records (persisted in this browser for the demo), the signed-in demo user,
// and an `act` helper that runs a workflow action on a copy of the state and commits it.

import { useSyncExternalStore } from 'react';
import type { ReferenceData } from '../../src/types.js';
import { DEFAULT_SETTINGS, type ReviewState, type User } from '../../src/review/model.js';
import { generateSeed } from '../../src/review/demo/seed.js';
import { withRateChanges } from '../../src/review/rules.js';
import { WorkflowError, type Ctx } from '../../src/review/workflow.js';
import { BASE_REF, BASELINE, HUMAN_CHECKS } from './data';

const KEY = 'clearpath-review-demo/v1';
const USER_KEY = 'clearpath-review-demo/user';

// Storage can be unavailable (private browsing, sandboxed frames): the app then works in memory.
const storage = {
  get(k: string): string | null { try { return window.localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string): boolean { try { window.localStorage.setItem(k, v); return true; } catch { return false; } },
};

let state: ReviewState = load();
let userId: string = storage.get(USER_KEY) ?? '';
let refCache: { n: number; ref: ReferenceData } | undefined;
const listeners = new Set<() => void>();
let version = 0;

/** Saved demo data, or undefined when there is none or it can't be read. */
function parse(raw: string | null): ReviewState | undefined {
  if (!raw) return undefined;
  try {
    const s = JSON.parse(raw) as ReviewState;
    // Settings added after a browser saved its demo data (such as the time zone) take their defaults.
    if (s.schema === 1 && Array.isArray(s.items)) return { ...s, settings: { ...DEFAULT_SETTINGS, ...s.settings } };
  } catch { /* unreadable */ }
  return undefined;
}

function load(): ReviewState {
  return parse(storage.get(KEY)) ?? seed();
}

function seed(): ReviewState {
  return generateSeed({ now: new Date().toISOString(), ref: BASE_REF, human: HUMAN_CHECKS, baseline: BASELINE });
}

let saveTimer: number | undefined;
export let storageWarning = '';
function persist() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    const before = storageWarning;
    storageWarning = storage.set(KEY, JSON.stringify(state)) ? '' : 'This browser is not saving demo data; changes last until you close the tab.';
    if (storageWarning !== before) emit();
  }, 200);
}

function emit() { version++; for (const l of listeners) l(); }

export function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

export function useStore(): { s: ReviewState; me: User | undefined; v: number } {
  const v = useSyncExternalStore(subscribe, () => version);
  return { s: state, me: state.users.find((u) => u.id === userId), v };
}

export function getState() { return state; }

export function currentRef(): ReferenceData {
  if (!refCache || refCache.n !== state.rateChanges.length) refCache = { n: state.rateChanges.length, ref: withRateChanges(BASE_REF, state.rateChanges) };
  return refCache.ref;
}

export function ctx(): Ctx { return { ref: currentRef(), human: HUMAN_CHECKS, now: new Date().toISOString() }; }

/** Run a workflow action. Returns an error message for the UI instead of throwing. */
export function act<T>(fn: (s: ReviewState, c: Ctx) => T): { ok: true; value: T } | { ok: false; error: string } {
  const next = structuredClone(state);
  try {
    const value = fn(next, ctx());
    state = next;
    persist();
    emit();
    return { ok: true, value };
  } catch (e) {
    if (e instanceof WorkflowError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: `Unexpected error: ${(e as Error).message}` };
  }
}

export function switchUser(id: string) {
  userId = id;
  storage.set(USER_KEY, id);
  emit();
}

const resetHooks: (() => void)[] = [];
/** Runs after the demo data is reset (the history store reloads the demo history). */
export function onReset(fn: () => void) { resetHooks.push(fn); }

export function resetDemo() {
  state = seed();
  refCache = undefined;
  persist();
  emit();
  for (const fn of resetHooks) fn();
}

// Save a freshly generated demo history right away, so a reload shows the same data.
if (!storage.get(KEY)) persist();

// Another tab acted: take its state, so the pipeline and every list update live across tabs.
window.addEventListener('storage', (e) => {
  if (e.key !== KEY || e.storageArea !== window.localStorage) return;
  const next = parse(e.newValue);
  if (!next) return;
  state = next;
  refCache = undefined;
  emit();
});
