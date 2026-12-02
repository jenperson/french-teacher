// App-wide queue of "add to word bank" jobs. Adding words runs an agent and can take a minute or
// more, so the jobs live outside any page: navigating away does not lose them, the header shows
// progress everywhere, and the word bank refreshes itself when a job finishes.
import { useSyncExternalStore } from 'react';
import { api } from './api.js';

let state = {
  jobs: [], // { id, words: [string], startedAt }
  notice: null, // { kind: 'ok' | 'error', text, id }
  version: 0, // bumps whenever the bank changed on the server
};
const listeners = new Set();
let nextId = 1;

function set(patch) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function usePending() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => state,
  );
}

export function dismissNotice() {
  set({ notice: null });
}

/** Queue words for the word bank. Resolves with the server response (or throws). */
export async function addToBank(words) {
  const list = words.map((w) => w.trim()).filter(Boolean);
  if (!list.length) return null;
  const id = nextId++;
  set({ jobs: [...state.jobs, { id, words: list, startedAt: Date.now() }] });
  try {
    const res = await api('/api/words/batch', { method: 'POST', body: { texts: list } });
    const a = res.added.length;
    const e = res.alreadyExisted.length;
    const text =
      list.length === 1
        ? a ? `✓ Added “${res.added[0].french}” to your word bank` : `“${list[0]}” is already in your word bank`
        : `✓ Added ${a} word${a === 1 ? '' : 's'} to your word bank${e ? ` · ${e} already there` : ''}`;
    set({ notice: { kind: 'ok', text, id }, version: state.version + 1 });
    return res;
  } catch (err) {
    const what = list.length === 1 ? `“${list[0]}”` : `${list.length} words`;
    set({ notice: { kind: 'error', text: `Couldn't add ${what}: ${err.message}`, id }, version: state.version + 1 });
    throw err;
  } finally {
    set({ jobs: state.jobs.filter((j) => j.id !== id) });
  }
}

/** Total number of words still being added. */
export function pendingCount(s) {
  return s.jobs.reduce((n, j) => n + j.words.length, 0);
}
