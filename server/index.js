import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './src/app.js';
import { createStore } from './src/store.js';
import { createMistralClient } from './src/mistral.js';
import { createAgentRunner } from './src/agents.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader: does not override variables already set in the environment.
const envPath = join(root, '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}

const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? '127.0.0.1';

const store = createStore();
const client = createMistralClient({
  apiKey: process.env.MISTRAL_API_KEY,
  model: process.env.MISTRAL_MODEL ?? 'mistral-large-4',
  ttsModel: 'voxtral-mini-tts-3-0',
  sttModel: 'voxtral-mini-transcribe-3',
  ttsVoiceId: process.env.TTS_VOICE_ID ?? 'voice_592',
});
const runner = createAgentRunner(client, store);
const app = createApp({ client, store, runner, workflowId: process.env.MISTRAL_WORKFLOW_ID || null });

// Serve the built client in production.
const dist = join(root, 'client', 'dist');
if (existsSync(dist)) {
  const { static: serveStatic } = await import('express');
  app.use(serveStatic(dist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(join(dist, 'index.html'));
  });
}

app.listen(port, host, () => {
  console.log(`French Teacher server listening on http://${host}:${port}`);
});
