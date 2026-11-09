# French Teacher — a Mistral App

A [Mistral App](https://docs.mistral.ai/studio/apps/overview) for learning French by reading and listening.
Scan French text with Mistral OCR, have it read aloud by Voxtral 3 in a French voice, speak it back and get
per-word pronunciation feedback from Voxtral 3 Transcribe, build a categorized word bank with verb
conjugations, drill it with flashcards, and generate stories from your own words with a Mistral Agent
running inside a Mistral Workflow.

## Project layout (Mistral `app` preset)

```
mistral.json        app modules (web / api / worker / postgres), used by `mistral deploy`
apps/web/           TanStack Start frontend
apps/api/           FastAPI backend (REST API, Mistral API + Agents API calls, Postgres via SQLAlchemy)
apps/worker/        Mistral Workflows worker: the `french-teacher-story` workflow
.env.example        required configuration
```

## AI components (all on Mistral platform)

| Feature | Mistral capability | Model |
| --- | --- | --- |
| Scan mode (image → text) | OCR API (`POST /v1/ocr`) | `mistral-ocr-latest` |
| Read aloud (TTS) | Speech API (`POST /v1/audio/speech`) | `voxtral-mini-tts-3-0`, French voice `voice_592` (Marie) |
| Pronunciation check (STT) | Transcriptions API (`POST /v1/audio/transcriptions`, `language=fr`) | `voxtral-mini-transcribe-3` |
| Word bank categorization / conjugations | Agents API — `french-teacher-word-bank-agent` | `mistral-large-4` (ML4) |
| Story generation + ≥50% bank-coverage check | Agents API — `french-teacher-story-agent` with `verify_bank_coverage` tool, orchestrated by the `french-teacher-story` Workflow | `mistral-large-4` |

## Features

- **Scan mode** — upload an image, OCR extracts the text, one click sends it to reading mode.
- **Reading mode** — read aloud whole (default pace `slow`, 5 speeds via `[pace=...]` tags) or per word on click;
  press-and-hold adds a word to the bank; "Practice aloud" records you and Voxtral Transcribe highlights words
  correct / needs-practice / missed via server-side transcript alignment; text is editable; readings are
  savable by name and can be reopened, edited, deleted.
- **Word bank** — agent groups words by category; verbs expand into conjugations grouped by tense; each word
  tracks EN→FR and FR→EN correct counts, "completed" at 20 each.
- **Flashcards** — random / category / select, 5–50 cards (default 20), random direction per card, results
  feed mastery counters.
- **Stories** — pick words and/or categories (or none); the workflow runs the story agent, which must call
  `verify_bank_coverage` and revise until ≥50% of story words come from the bank; the result auto-saves as a reading.

Error handling fails early: 400 validation, 404 missing, 422 precondition, upstream Mistral errors as 5xx.

## Run locally

```bash
mistral login
cp .env.example .env   # set MISTRAL_API_KEY
mistral dev            # starts postgres + api + worker + web behind a local gateway
```

Or run the modules directly:

```bash
cd apps/api && uv run --extra test pytest        # tests (SQLite, mocked Mistral client)
cd apps/api && uv run main                       # API on 127.0.0.1:8000
cd apps/worker && uv run mistral workflows worker
cd apps/web && npm install && npm run dev       # frontend (proxies /api to :8000)
```

## Deploy

Push this repository to GitHub and run:

```bash
mistral deploy
```

Studio builds the modules declared in `mistral.json` and hosts the app with authentication. Set
`MISTRAL_API_KEY` in the **Secrets** tab of the app in Studio for the `api` and `worker` modules.
Your organization's plan must include Apps. (I can't run deployments from my sandbox — this step is yours.)
