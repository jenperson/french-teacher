import express from 'express';
import { ApiError } from './mistral.js';
import { alignTranscript } from './align.js';
import { normalizeWord } from './agents.js';

const PACES = ['very-slow', 'slow', 'moderate', 'fast', 'very-fast'];
const DIRECTIONS = ['en-to-fr', 'fr-to-en'];
const COMPLETION_TARGET = 20;
const MIN_CARDS = 5;
const MAX_CARDS = 50;
const DEFAULT_CARDS = 20;

function badRequest(message) {
  return new ApiError(message, 400);
}

function requireString(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw badRequest(`${field} must be a non-empty string`);
  return value.trim();
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createApp({ client, store, runner, workflowId = null }) {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  app.post('/api/scan', async (req, res, next) => {
    try {
      const image = requireString(req.body?.image, 'image');
      if (!image.startsWith('data:image/')) throw badRequest('image must be a base64 data URL (data:image/...)');
      const text = await client.ocrProcessImage(image);
      if (!text) throw new ApiError('OCR returned no text for this image', 422);
      res.json({ text });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/tts', async (req, res, next) => {
    try {
      const text = requireString(req.body?.text, 'text');
      const pace = req.body?.pace ?? 'slow';
      if (!PACES.includes(pace)) throw badRequest(`pace must be one of: ${PACES.join(', ')}`);
      const voiceId = typeof req.body?.voiceId === 'string' && req.body.voiceId ? req.body.voiceId : undefined;
      const { audio, mime } = await client.speech({ text, voiceId, pace });
      res.json({ audio, mime });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/transcribe', async (req, res, next) => {
    try {
      const audio = requireString(req.body?.audio, 'audio');
      const base64 = audio.startsWith('data:') ? audio.slice(audio.indexOf(',') + 1) : audio;
      const expectedText = requireString(req.body?.expectedText, 'expectedText');
      const filename = typeof req.body?.filename === 'string' ? req.body.filename : 'recording.webm';
      const { text, segments } = await client.transcribe({ audioBase64: base64, filename });
      const words = alignTranscript(expectedText, text);
      res.json({ transcript: text, segments, words });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/words', (req, res) => {
    res.json({ words: store.listWords(), completionTarget: COMPLETION_TARGET });
  });

  app.post('/api/words', async (req, res, next) => {
    try {
      const text = requireString(req.body?.text, 'text');
      const analysis = await runner.analyzeWords([text]);
      const entry = analysis.entries?.[0];
      if (!entry?.french) throw new ApiError('Word bank agent did not return an entry', 502);
      const key = normalizeWord(entry.french);
      const existing = store.listWords().find((w) => normalizeWord(w.french) === key);
      if (existing) {
        res.json({ word: existing, alreadyExisted: true });
        return;
      }
      const word = store.addWord({
        id: store.id(),
        french: entry.french,
        english: entry.english ?? '',
        category: entry.category ?? 'other',
        isVerb: Boolean(entry.isVerb),
        conjugations: entry.isVerb ? entry.conjugations ?? {} : {},
        enToFr: 0,
        frToEn: 0,
        completed: false,
        createdAt: new Date().toISOString(),
      });
      res.status(201).json({ word });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/words/:id', (req, res, next) => {
    try {
      if (!store.removeWord(req.params.id)) throw new ApiError('Word not found', 404);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/words/:id/progress', (req, res, next) => {
    try {
      const word = store.getWord(req.params.id);
      if (!word) throw new ApiError('Word not found', 404);
      const direction = req.body?.direction;
      if (!DIRECTIONS.includes(direction)) throw badRequest(`direction must be one of: ${DIRECTIONS.join(', ')}`);
      const correct = Boolean(req.body?.correct);
      if (correct) {
        if (direction === 'en-to-fr') word.enToFr += 1;
        else word.frToEn += 1;
        word.completed = word.enToFr >= COMPLETION_TARGET && word.frToEn >= COMPLETION_TARGET;
      }
      store.save();
      res.json({ word, completionTarget: COMPLETION_TARGET });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/readings', (req, res) => res.json({ readings: store.listReadings() }));

  app.post('/api/readings', (req, res, next) => {
    try {
      const name = requireString(req.body?.name, 'name');
      const text = requireString(req.body?.text, 'text');
      const reading = store.addReading({ id: store.id(), name, text, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      res.status(201).json({ reading });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/readings/:id', (req, res, next) => {
    try {
      const reading = store.getReading(req.params.id);
      if (!reading) throw new ApiError('Reading not found', 404);
      res.json({ reading });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/readings/:id', (req, res, next) => {
    try {
      const patch = {};
      if (req.body?.name !== undefined) patch.name = requireString(req.body.name, 'name');
      if (req.body?.text !== undefined) patch.text = requireString(req.body.text, 'text');
      const reading = store.updateReading(req.params.id, patch);
      if (!reading) throw new ApiError('Reading not found', 404);
      res.json({ reading });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/readings/:id', (req, res, next) => {
    try {
      if (!store.removeReading(req.params.id)) throw new ApiError('Reading not found', 404);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/flashcards', (req, res, next) => {
    try {
      const mode = req.body?.mode ?? 'random';
      if (!['random', 'category', 'select'].includes(mode)) throw badRequest('mode must be random, category or select');
      let count = Number(req.body?.count ?? DEFAULT_CARDS);
      if (!Number.isInteger(count)) throw badRequest('count must be an integer');
      count = Math.min(MAX_CARDS, Math.max(MIN_CARDS, count));

      const words = store.listWords();
      if (words.length === 0) throw new ApiError('The word bank is empty. Add words before starting flashcards.', 422);

      let pool;
      if (mode === 'category') {
        const category = requireString(req.body?.category, 'category');
        pool = words.filter((w) => w.category === category);
        if (pool.length === 0) throw new ApiError(`No words in category "${category}"`, 422);
        pool = shuffle(pool).slice(0, Math.min(count, pool.length));
      } else if (mode === 'select') {
        const ids = Array.isArray(req.body?.wordIds) ? req.body.wordIds : [];
        if (ids.length < MIN_CARDS) throw badRequest(`select mode requires at least ${MIN_CARDS} words`);
        pool = ids.map((id) => store.getWord(id)).filter(Boolean).slice(0, Math.min(count, ids.length));
      } else {
        pool = shuffle(words).slice(0, Math.min(count, words.length));
      }
      if (pool.length < MIN_CARDS && mode !== 'category') throw new ApiError(`Not enough words in the bank (need at least ${MIN_CARDS})`, 422);

      const cards = pool.map((w) => ({ id: w.id, french: w.french, english: w.english, category: w.category, isVerb: w.isVerb }));
      res.json({ cards, mode, count: cards.length, limits: { min: MIN_CARDS, max: MAX_CARDS, default: DEFAULT_CARDS } });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/stories', (req, res, next) => {
    try {
      const name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim() : null;
      const wordIds = Array.isArray(req.body?.wordIds) ? req.body.wordIds.filter((id) => store.getWord(id)) : [];
      const categories = Array.isArray(req.body?.categories) ? req.body.categories.filter((c) => typeof c === 'string') : [];
      const bank = store.listWords();
      if (bank.length === 0) throw new ApiError('The word bank is empty. Add words before generating a story.', 422);

      const story = store.addStory({
        id: store.id(),
        name: name ?? `Histoire ${new Date().toLocaleDateString('fr-FR')}`,
        status: 'running',
        wordIds,
        categories,
        text: null,
        title: null,
        bankCoveragePercent: null,
        readingId: null,
        error: null,
        createdAt: new Date().toISOString(),
        finishedAt: null,
      });
      res.status(202).json({ story });
      runStoryJob(story.id).catch(() => {});
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/stories', (req, res) => res.json({ stories: store.listStories() }));

  app.get('/api/stories/:id', (req, res, next) => {
    try {
      const story = store.getStory(req.params.id);
      if (!story) throw new ApiError('Story job not found', 404);
      res.json({ story });
    } catch (err) {
      next(err);
    }
  });

  async function runStoryJob(storyId) {
    const story = store.getStory(storyId);
    const selectedWords = store
      .listWords()
      .filter((w) => story.wordIds.includes(w.id) || story.categories.includes(w.category))
      .map((w) => w.french);
    try {
      let result;
      if (workflowId) {
        result = await runViaWorkflow(story);
      } else {
        result = await runner.generateStory({
          bank: store.listWords(),
          selectedWords,
          selectedCategories: story.categories,
        });
      }
      const text = `${result.title ?? story.name}\n\n${result.story ?? ''}`.trim();
      if (!result.story) throw new ApiError('Story agent returned an empty story', 502);
      const reading = store.addReading({
        id: store.id(),
        name: story.name,
        text,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      store.updateStory(storyId, {
        status: 'completed',
        title: result.title ?? null,
        text,
        bankCoveragePercent: result.bankCoveragePercent ?? null,
        readingId: reading.id,
        finishedAt: new Date().toISOString(),
      });
    } catch (err) {
      store.updateStory(storyId, { status: 'failed', error: err.message, finishedAt: new Date().toISOString() });
    }
  }

  async function runViaWorkflow(story) {
    const execution = await client.startWorkflowExecution(workflowId, {
      bank: store.listWords().map((w) => ({ french: w.french, english: w.english, category: w.category })),
      selectedWordIds: story.wordIds,
      selectedCategories: story.categories,
    });
    const executionId = execution.id ?? execution.execution_id;
    if (!executionId) throw new ApiError('Workflow did not return an execution id', 502, JSON.stringify(execution).slice(0, 300));
    for (let i = 0; i < 120; i++) {
      await sleep(5000);
      const run = await client.getWorkflowExecution(executionId);
      const status = (run.status ?? '').toLowerCase();
      if (status === 'completed' || status === 'success') return run.output ?? run.result;
      if (status === 'failed' || status === 'error' || status === 'cancelled') {
        throw new ApiError(`Workflow execution ${executionId} ended with status ${status}`, 502);
      }
    }
    throw new ApiError(`Workflow execution ${executionId} did not finish in time`, 504);
  }

  app.use((err, req, res, next) => {
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: err.message });
  });

  return app;
}
