# French Teacher

A full-stack app for learning French by reading and listening. Scan French text with Mistral OCR, have it read
aloud by Voxtral 3 in a French voice, speak it back and get per-word pronunciation feedback from Voxtral 3
Transcribe, build a categorized word bank with verb conjugations, drill it with flashcards, and generate stories
from your own words with a Mistral Agent.

## Architecture

```
server/   Node.js + Express API (port 3001)
client/   React + Vite SPA, served by the server in production
```

AI features all go through Mistral platform capabilities:

| Feature | Mistral capability | Model |
| --- | --- | --- |
| Scan mode (image → text) | OCR API (`POST /v1/ocr`) | `mistral-ocr-latest` |
| Read aloud (TTS) | Speech API (`POST /v1/audio/speech`) | `voxtral-mini-tts-3-0`, French voice `voice_592` (Marie) |
| Pronunciation check (STT) | Transcriptions API (`POST /v1/audio/transcriptions`, `language=fr`) | `voxtral-mini-transcribe-3` |
| Word bank categorization / conjugations | Agents API (word bank agent) | `mistral-large-4` (ML4) |
| Story generation + 50% bank-coverage verification | Agents API (story agent with `verify_bank_coverage` tool) | `mistral-large-4` |
| Background story generation | Mistral Workflows when `MISTRAL_WORKFLOW_ID` is set; otherwise a built-in background pipeline with the same steps (generate → verify → auto-save) | — |

## Components

- **Scan mode** — upload an image, OCR extracts the text, one click sends it to reading mode.
- **Reading mode** — text is read aloud as a whole (default pace `slow`, changeable via pace tags) or word by
  word on click. Press-and-hold a word to add it to the word bank (after a practice run it plays the correct
  pronunciation). "Practice aloud" records you with the mic; Voxtral Transcribe transcribes it and words are
  highlighted green (correct) / red (needs practice) / grey (missed). Text is editable, savable by name, and
  saved readings can be reopened, edited, and deleted.
- **Word bank** — an agent groups words by category; verbs are expanded into conjugations organized by tense.
  Each word tracks correct identifications English→French and French→English; at 20 each it is "completed".
- **Flashcards** — built from the bank in random / category / select modes, 5–50 cards (default 20). Each card
  is asked in a random direction and results feed the mastery counters.
- **Story generation** — pick words and/or categories (or nothing). The story agent must call
  `verify_bank_coverage` and revise until ≥50% of the story's content words come from the bank. Generation runs
  in the background and the result is auto-saved as a reading.

## Setup

```bash
cp .env.example .env   # add your MISTRAL_API_KEY
npm install
npm run build          # build the client
npm start              # http://localhost:3001
```

For development with hot reload: `npm run dev:server` and `npm run dev:client` (client proxies `/api` to the server).

## Configuration

See `.env.example`. Notable variables: `MISTRAL_API_KEY` (required), `PORT`, `MISTRAL_MODEL` (default
`mistral-large-4`), `MISTRAL_WORKFLOW_ID` (delegate story generation to a Mistral Workflow execution),
`TTS_VOICE_ID` (default French voice `voice_592`).

## Error handling

The server fails early: input validation returns `400`, missing resources `404`, empty-bank preconditions `422`,
and any upstream Mistral error is surfaced as a `5xx` with the API's message — errors are not swallowed.

## Tests

```bash
npm test   # node:test suite for alignment logic and API routes (mocked Mistral client)
```
