import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let base;
let server;
let dir;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ft-test-'));
  process.env.MISTRAL_API_KEY = 'test-key';
  const { createApp } = await import('../src/app.js');
  const { createStore } = await import('../src/store.js');
  const store = createStore();
  const client = {
    ocrProcessImage: async () => 'Bonjour le monde',
    speech: async ({ text, pace }) => ({ audio: Buffer.from(`audio:${pace}:${text}`).toString('base64'), mime: 'audio/mpeg' }),
    transcribe: async () => ({ text: 'Bonjour le monde', segments: [] }),
  };
  const runner = {
    analyzeWords: async ([text]) => ({
      entries: [{ french: text.toLowerCase(), english: 'hello world', category: 'greetings', isVerb: false, conjugations: {} }],
    }),
    generateStory: async () => ({ title: 'Titre', story: 'Bonjour le monde.', bankCoveragePercent: 100 }),
  };
  const app = createApp({ client, store, runner });
  server = app.listen(0);
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

async function req(path, options = {}) {
  const res = await fetch(`${base}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test('health', async () => {
  const r = await req('/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
});

test('scan requires a data URL image', async () => {
  const r = await req('/api/scan', { method: 'POST', body: { image: 'not-an-image' } });
  assert.equal(r.status, 400);
});

test('scan returns OCR text', async () => {
  const r = await req('/api/scan', { method: 'POST', body: { image: 'data:image/png;base64,AAAA' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.text, 'Bonjour le monde');
});

test('tts rejects invalid pace', async () => {
  const r = await req('/api/tts', { method: 'POST', body: { text: 'bonjour', pace: 'ludicrous' } });
  assert.equal(r.status, 400);
});

test('word lifecycle: add, progress to completion, delete', async () => {
  const add = await req('/api/words', { method: 'POST', body: { text: 'Bonjour' } });
  assert.equal(add.status, 201);
  const id = add.body.word.id;
  assert.equal(add.body.word.completed, false);

  const dup = await req('/api/words', { method: 'POST', body: { text: 'bonjour' } });
  assert.equal(dup.body.alreadyExisted, true);

  for (let i = 0; i < 20; i++) {
    const p1 = await req(`/api/words/${id}/progress`, { method: 'POST', body: { direction: 'en-to-fr', correct: true } });
    assert.equal(p1.status, 200);
    const p2 = await req(`/api/words/${id}/progress`, { method: 'POST', body: { direction: 'fr-to-en', correct: true } });
    assert.equal(p2.status, 200);
  }
  const list = await req('/api/words');
  const word = list.body.words.find((w) => w.id === id);
  assert.equal(word.enToFr, 20);
  assert.equal(word.frToEn, 20);
  assert.equal(word.completed, true);

  const wrong = await req(`/api/words/${id}/progress`, { method: 'POST', body: { direction: 'nope', correct: true } });
  assert.equal(wrong.status, 400);

  const del = await req(`/api/words/${id}`, { method: 'DELETE' });
  assert.equal(del.status, 204);
});

test('readings CRUD', async () => {
  const create = await req('/api/readings', { method: 'POST', body: { name: 'Ma lecture', text: 'Bonjour.' } });
  assert.equal(create.status, 201);
  const id = create.body.reading.id;
  const get = await req(`/api/readings/${id}`);
  assert.equal(get.body.reading.name, 'Ma lecture');
  const put = await req(`/api/readings/${id}`, { method: 'PUT', body: { text: 'Bonjour le monde.' } });
  assert.equal(put.body.reading.text, 'Bonjour le monde.');
  const del = await req(`/api/readings/${id}`, { method: 'DELETE' });
  assert.equal(del.status, 204);
  const missing = await req(`/api/readings/${id}`);
  assert.equal(missing.status, 404);
});

test('flashcards validation and selection', async () => {
  const empty = await req('/api/flashcards', { method: 'POST', body: { mode: 'random', count: 20 } });
  assert.equal(empty.status, 422);

  for (const w of ['un', 'deux', 'trois', 'quatre', 'cinq', 'six']) {
    await req('/api/words', { method: 'POST', body: { text: w } });
  }
  const bad = await req('/api/flashcards', { method: 'POST', body: { mode: 'select', count: 20, wordIds: ['x'] } });
  assert.equal(bad.status, 400);

  const ids = (await req('/api/words')).body.words.map((w) => w.id);
  const ok = await req('/api/flashcards', { method: 'POST', body: { mode: 'select', count: 50, wordIds: ids } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.count, 6);
  assert.equal(ok.body.limits.max, 50);
});

test('transcribe aligns words', async () => {
  const r = await req('/api/transcribe', {
    method: 'POST',
    body: { audio: 'data:audio/webm;base64,AAAA', expectedText: 'Bonjour le monde' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.words.length, 3);
  assert.ok(r.body.words.every((w) => w.status === 'correct'));
});

test('story job completes and auto-saves a reading', async () => {
  const start = await req('/api/stories', { method: 'POST', body: { name: 'Test', wordIds: [] } });
  assert.equal(start.status, 202);
  const id = start.body.story.id;
  let story;
  for (let i = 0; i < 50; i++) {
    const r = await req(`/api/stories/${id}`);
    story = r.body.story;
    if (story.status !== 'running') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(story.status, 'completed');
  assert.ok(story.readingId);
  const reading = await req(`/api/readings/${story.readingId}`);
  assert.equal(reading.status, 200);
  assert.ok(reading.body.reading.text.includes('Bonjour le monde.'));
  rmSync(dir, { recursive: true, force: true });
  server.close();
});
