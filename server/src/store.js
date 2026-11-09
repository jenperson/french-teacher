import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
const DB_PATH = join(DATA_DIR, 'db.json');

const EMPTY = { words: [], readings: [], stories: [] };

function load() {
  try {
    return { ...EMPTY, ...JSON.parse(readFileSync(DB_PATH, 'utf8')) };
  } catch (err) {
    if (err.code === 'ENOENT') return { ...EMPTY };
    throw err;
  }
}

function persist(db) {
  mkdirSync(dirname(DB_PATH), { recursive: true });
  const tmp = `${DB_PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify(db, null, 2));
  renameSync(tmp, DB_PATH);
}

export function createStore() {
  let db = load();
  const save = () => persist(db);

  return {
    get db() {
      return db;
    },
    save,
    id: () => randomUUID(),

    listWords: () => db.words,
    getWord: (id) => db.words.find((w) => w.id === id),
    addWord: (word) => {
      db.words.push(word);
      save();
      return word;
    },
    removeWord: (id) => {
      const i = db.words.findIndex((w) => w.id === id);
      if (i === -1) return false;
      db.words.splice(i, 1);
      save();
      return true;
    },
    updateWord: (id, patch) => {
      const w = db.words.find((x) => x.id === id);
      if (!w) return null;
      Object.assign(w, patch);
      save();
      return w;
    },

    listReadings: () => db.readings,
    getReading: (id) => db.readings.find((r) => r.id === id),
    addReading: (reading) => {
      db.readings.push(reading);
      save();
      return reading;
    },
    updateReading: (id, patch) => {
      const r = db.readings.find((x) => x.id === id);
      if (!r) return null;
      Object.assign(r, patch, { updatedAt: new Date().toISOString() });
      save();
      return r;
    },
    removeReading: (id) => {
      const i = db.readings.findIndex((r) => r.id === id);
      if (i === -1) return false;
      db.readings.splice(i, 1);
      save();
      return true;
    },

    listStories: () => db.stories,
    getStory: (id) => db.stories.find((s) => s.id === id),
    addStory: (story) => {
      db.stories.push(story);
      save();
      return story;
    },
    updateStory: (id, patch) => {
      const s = db.stories.find((x) => x.id === id);
      if (!s) return null;
      Object.assign(s, patch);
      save();
      return s;
    },
  };
}
