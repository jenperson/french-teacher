import { useSyncExternalStore } from 'react';

let reading = { id: null, name: null, text: '' };
const listeners = new Set();

export function getReading() {
  return reading;
}

export function setReading(next) {
  reading = next;
  listeners.forEach((l) => l());
}

export function useReading() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getReading,
    getReading,
  );
}
