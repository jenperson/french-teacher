import base64
import json
import os
import random
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .agents import AgentError, AgentRunner, extract_json
from .align import align_transcript, normalize_word
from .db import Reading, Story, Word, get_session, init_db
from .mistral_client import ApiError, MistralClient

PACES = ["very-slow", "slow", "moderate", "fast", "very-fast"]
DIRECTIONS = ["en-to-fr", "fr-to-en"]
COMPLETION_TARGET = 20
MIN_CARDS = 5
MAX_CARDS = 50
DEFAULT_CARDS = 20
STORY_WORKFLOW_ID = os.environ.get("STORY_WORKFLOW_ID", "french-teacher-story")
# Task queue the story worker listens on; must match the worker's DEPLOYMENT_NAME (default in
# apps/worker/src/worker/entrypoints/worker.py).
STORY_DEPLOYMENT_NAME = os.environ.get("STORY_DEPLOYMENT_NAME") or os.environ.get("DEPLOYMENT_NAME") or "french-teacher"

app = FastAPI(title="French Teacher API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

client = MistralClient(os.environ.get("MISTRAL_API_KEY"), os.environ.get("TTS_VOICE_ID", "voice_592"))
runner = AgentRunner(client)


def get_db():
    db = get_session()
    try:
        yield db
    finally:
        db.close()


@app.on_event("startup")
def startup():
    init_db()


def api_error(exc: Exception):
    status = getattr(exc, "status", 500)
    if status >= 500:
        print(f"[api] error: {exc}")
    return HTTPException(status_code=status, detail=str(exc))


@app.exception_handler(ApiError)
async def api_error_handler(request, exc: ApiError):
    return api_error(exc)


@app.exception_handler(AgentError)
async def agent_error_handler(request, exc: AgentError):
    return api_error(exc)


class ScanRequest(BaseModel):
    image: str


class TtsRequest(BaseModel):
    text: str
    pace: str = "slow"
    voiceId: str | None = None


class TranscribeRequest(BaseModel):
    audio: str
    expectedText: str
    filename: str = "recording.webm"


class WordRequest(BaseModel):
    text: str


class WordBatchRequest(BaseModel):
    texts: list[str]


class TranslateRequest(BaseModel):
    word: str
    sentence: str | None = None


class ProgressRequest(BaseModel):
    direction: str
    correct: bool


class ReadingRequest(BaseModel):
    name: str
    text: str


class ReadingPatch(BaseModel):
    name: str | None = None
    text: str | None = None


class FlashcardsRequest(BaseModel):
    mode: str = "random"
    count: int = DEFAULT_CARDS
    category: str | None = None
    wordIds: list[str] | None = None


class StoryRequest(BaseModel):
    name: str | None = None  # also the story's title/theme when given
    wordIds: list[str] | None = None
    categories: list[str] | None = None
    bankShare: int = 50  # target % of the story's content words that come from the word bank
    length: str = "medium"  # short | medium | long


STORY_LENGTHS = ("short", "medium", "long")
BANK_SHARE_RANGE = (10, 90)


def require_str(value: str | None, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise HTTPException(status_code=400, detail=f"{field} must be a non-empty string")
    return value.strip()


@app.get("/api/health")
def health():
    return {"ok": True}


@app.post("/api/scan")
def scan(req: ScanRequest):
    image = require_str(req.image, "image")
    if not image.startswith("data:image/"):
        raise HTTPException(status_code=400, detail="image must be a base64 data URL (data:image/...)")
    text = client.ocr_process_image(image)
    if not text:
        raise HTTPException(status_code=422, detail="OCR returned no text for this image")
    return {"text": text}


@app.post("/api/tts")
def tts(req: TtsRequest):
    text = require_str(req.text, "text")
    if req.pace not in PACES:
        raise HTTPException(status_code=400, detail=f"pace must be one of: {', '.join(PACES)}")
    if len(text.split()) > 1:
        return client.speech(text, req.pace, req.voiceId)
    return speak_single_word(text, req.pace, req.voiceId)


def speak_single_word(word: str, pace: str, voice_id: str | None) -> dict:
    """The TTS model tends to invent extra speech around a lone bare word ("matin" -> a made-up sentence).
    Framing it in French quotes keeps it to the word; as a safety net, retry when the audio is far
    longer than one word could take and keep the shortest result."""
    limit = 9000 + 500 * len(word)  # bytes of mp3; a spoken word is ~4-10 KB, invented sentences 20 KB+
    best = None
    for _ in range(3):
        res = client.speech(f"« {word} »", pace, voice_id)
        size = len(base64.b64decode(res["audio"]))
        if best is None or size < best[0]:
            best = (size, res)
        if size <= limit:
            break
    return best[1]


@app.post("/api/transcribe")
def transcribe(req: TranscribeRequest):
    audio = require_str(req.audio, "audio")
    base64_data = audio.split(",", 1)[1] if audio.startswith("data:") else audio
    expected = require_str(req.expectedText, "expectedText")
    result = client.transcribe(base64_data, req.filename)
    words = align_transcript(expected, result["text"])
    return {"transcript": result["text"], "segments": result["segments"], "words": words}


TRANSLATE_MODEL = os.environ.get("TRANSLATE_MODEL", "mistral-small-latest")
TRANSLATE_PROMPT = """You are a French-English dictionary for a learner. Given a French word and the sentence it
appears in, return ONLY a JSON object:
{"lemma": "<dictionary form, with article for nouns, e.g. 'la pomme', infinitive for verbs>",
 "english": "<short English meaning of the word as used in this sentence>",
 "partOfSpeech": "<noun|verb|adjective|adverb|pronoun|preposition|article|conjunction|other>",
 "note": "<optional, max 12 words: e.g. the verb form ('il mange: present, 3rd person') or gender; empty if nothing useful>"}"""


@app.post("/api/translate")
def translate(req: TranslateRequest):
    """Fast, in-context meaning of a single word (the word-bank agent is far too slow for a tap)."""
    word = require_str(req.word, "word")
    sentence = (req.sentence or "").strip()[:500]
    res = client.post(
        "/chat/completions",
        {
            "model": TRANSLATE_MODEL,
            "temperature": 0,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": TRANSLATE_PROMPT},
                {"role": "user", "content": json.dumps({"word": word, "sentence": sentence}, ensure_ascii=False)},
            ],
        },
    )
    content = ((res.get("choices") or [{}])[0].get("message") or {}).get("content")
    try:
        data = extract_json(content)
    except AgentError as exc:
        raise HTTPException(status_code=502, detail=f"Translation failed: {exc}") from exc
    return {
        "word": word,
        "lemma": str(data.get("lemma") or word),
        "english": str(data.get("english") or ""),
        "partOfSpeech": str(data.get("partOfSpeech") or ""),
        "note": str(data.get("note") or ""),
    }


@app.get("/api/words")
def list_words(db: Session = Depends(get_db)):
    words = db.scalars(select(Word).order_by(Word.created_at)).all()
    return {"words": [word_to_dict(w) for w in words], "completionTarget": COMPLETION_TARGET}


def word_to_dict(w: Word) -> dict:
    return {
        "id": w.id,
        "french": w.french,
        "english": w.english,
        "category": w.category,
        "isVerb": w.is_verb,
        "conjugations": w.conjugations,
        "enToFr": w.en_to_fr,
        "frToEn": w.fr_to_en,
        "completed": w.completed,
        "createdAt": w.created_at.isoformat(),
    }


def store_entry(db: Session, entry: dict, existing: dict) -> tuple[Word, bool]:
    """Insert an analyzed entry unless its French form is already in the bank. Returns (word, already_existed)."""
    key = normalize_word(entry["french"])
    if key in existing:
        return existing[key], True
    word = Word(
        french=entry["french"],
        english=entry.get("english", ""),
        category=entry.get("category", "other"),
        is_verb=bool(entry.get("isVerb")),
        conjugations=entry.get("conjugations", {}) if entry.get("isVerb") else {},
    )
    db.add(word)
    existing[key] = word
    return word, False


def bank_index(db: Session) -> dict:
    return {normalize_word(w.french): w for w in db.scalars(select(Word)).all()}


@app.post("/api/words", status_code=201)
def add_word(req: WordRequest, db: Session = Depends(get_db)):
    text = require_str(req.text, "text")
    analysis = runner.analyze_words([text])
    entry = (analysis.get("entries") or [None])[0]
    if not entry or not entry.get("french"):
        raise HTTPException(status_code=502, detail="Word bank agent did not return an entry")
    word, existed = store_entry(db, entry, bank_index(db))
    if existed:
        return {"word": word_to_dict(word), "alreadyExisted": True}
    db.commit()
    db.refresh(word)
    return {"word": word_to_dict(word)}


BATCH_MAX = 100
BATCH_CHUNK = 10


@app.post("/api/words/batch", status_code=201)
def add_words(req: WordBatchRequest, db: Session = Depends(get_db)):
    """Add several words at once: one agent call per chunk of words, chunks analyzed in parallel."""
    seen: set[str] = set()
    texts = []
    for t in req.texts or []:
        k = normalize_word(t)
        if k and k not in seen:
            seen.add(k)
            texts.append(t.strip())
    if not texts:
        raise HTTPException(status_code=400, detail="texts must contain at least one word")
    if len(texts) > BATCH_MAX:
        raise HTTPException(status_code=400, detail=f"At most {BATCH_MAX} words can be added at once")

    existing = bank_index(db)
    # Skip the (slow) agent for words that are already in the bank exactly as written.
    todo = [t for t in texts if normalize_word(t) not in existing]
    already = [existing[normalize_word(t)] for t in texts if normalize_word(t) in existing]

    chunks = [todo[i : i + BATCH_CHUNK] for i in range(0, len(todo), BATCH_CHUNK)]
    entries: list[dict] = []
    if chunks:
        with ThreadPoolExecutor(max_workers=min(4, len(chunks))) as pool:
            for analysis in pool.map(runner.analyze_words, chunks):
                entries.extend(e for e in analysis.get("entries") or [] if e and e.get("french"))

    added = []
    for entry in entries:
        word, existed = store_entry(db, entry, existing)
        (already if existed else added).append(word)
    db.commit()
    for w in added:
        db.refresh(w)
    unique_already = list({w.id: w for w in already if w not in added}.values())
    return {"added": [word_to_dict(w) for w in added], "alreadyExisted": [word_to_dict(w) for w in unique_already]}


@app.delete("/api/words/{word_id}", status_code=204)
def delete_word(word_id: str, db: Session = Depends(get_db)):
    word = db.get(Word, word_id)
    if not word:
        raise HTTPException(status_code=404, detail="Word not found")
    db.delete(word)
    db.commit()
    return None


@app.post("/api/words/{word_id}/progress")
def word_progress(word_id: str, req: ProgressRequest, db: Session = Depends(get_db)):
    word = db.get(Word, word_id)
    if not word:
        raise HTTPException(status_code=404, detail="Word not found")
    if req.direction not in DIRECTIONS:
        raise HTTPException(status_code=400, detail=f"direction must be one of: {', '.join(DIRECTIONS)}")
    if req.correct:
        if req.direction == "en-to-fr":
            word.en_to_fr += 1
        else:
            word.fr_to_en += 1
        word.completed = word.en_to_fr >= COMPLETION_TARGET and word.fr_to_en >= COMPLETION_TARGET
    db.commit()
    db.refresh(word)
    return {"word": word_to_dict(word), "completionTarget": COMPLETION_TARGET}


@app.get("/api/readings")
def list_readings(db: Session = Depends(get_db)):
    readings = db.scalars(select(Reading).order_by(Reading.created_at.desc())).all()
    return {"readings": [reading_to_dict(r) for r in readings]}


def reading_to_dict(r: Reading) -> dict:
    return {"id": r.id, "name": r.name, "text": r.text, "createdAt": r.created_at.isoformat(), "updatedAt": r.updated_at.isoformat()}


@app.post("/api/readings", status_code=201)
def create_reading(req: ReadingRequest, db: Session = Depends(get_db)):
    reading = Reading(name=require_str(req.name, "name"), text=require_str(req.text, "text"))
    db.add(reading)
    db.commit()
    db.refresh(reading)
    return {"reading": reading_to_dict(reading)}


@app.get("/api/readings/{reading_id}")
def get_reading(reading_id: str, db: Session = Depends(get_db)):
    reading = db.get(Reading, reading_id)
    if not reading:
        raise HTTPException(status_code=404, detail="Reading not found")
    return {"reading": reading_to_dict(reading)}


@app.put("/api/readings/{reading_id}")
def update_reading(reading_id: str, req: ReadingPatch, db: Session = Depends(get_db)):
    reading = db.get(Reading, reading_id)
    if not reading:
        raise HTTPException(status_code=404, detail="Reading not found")
    if req.name is not None:
        reading.name = require_str(req.name, "name")
    if req.text is not None:
        reading.text = require_str(req.text, "text")
    reading.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(reading)
    return {"reading": reading_to_dict(reading)}


@app.delete("/api/readings/{reading_id}", status_code=204)
def delete_reading(reading_id: str, db: Session = Depends(get_db)):
    reading = db.get(Reading, reading_id)
    if not reading:
        raise HTTPException(status_code=404, detail="Reading not found")
    # A story's text lives in the reading it was saved as; without it the story is an empty shell.
    for story in db.scalars(select(Story).where(Story.reading_id == reading_id)).all():
        db.delete(story)
    db.delete(reading)
    db.commit()
    return None


@app.post("/api/flashcards")
def flashcards(req: FlashcardsRequest, db: Session = Depends(get_db)):
    if req.mode not in ("random", "category", "select"):
        raise HTTPException(status_code=400, detail="mode must be random, category or select")
    if not isinstance(req.count, int):
        raise HTTPException(status_code=400, detail="count must be an integer")
    count = min(MAX_CARDS, max(MIN_CARDS, req.count))

    words = db.scalars(select(Word)).all()
    if not words:
        raise HTTPException(status_code=422, detail="The word bank is empty. Add words before starting flashcards.")

    if req.mode == "category":
        category = require_str(req.category, "category")
        pool = [w for w in words if w.category == category]
        if not pool:
            raise HTTPException(status_code=422, detail=f'No words in category "{category}"')
        pool = random.sample(pool, min(len(pool), count))
    elif req.mode == "select":
        ids = req.wordIds or []
        if len(ids) < MIN_CARDS:
            raise HTTPException(status_code=400, detail=f"select mode requires at least {MIN_CARDS} words")
        by_id = {w.id: w for w in words}
        pool = [by_id[i] for i in ids if i in by_id][:count]
    else:
        pool = random.sample(words, min(len(words), count))
    if len(pool) < MIN_CARDS and req.mode != "category":
        raise HTTPException(status_code=422, detail=f"Not enough words in the bank (need at least {MIN_CARDS})")

    cards = [
        {"id": w.id, "french": w.french, "english": w.english, "category": w.category, "isVerb": w.is_verb}
        for w in pool
    ]
    return {"cards": cards, "mode": req.mode, "count": len(cards), "limits": {"min": MIN_CARDS, "max": MAX_CARDS, "default": DEFAULT_CARDS}}


@app.post("/api/stories", status_code=202)
def create_story(req: StoryRequest, db: Session = Depends(get_db)):
    if req.length not in STORY_LENGTHS:
        raise HTTPException(status_code=400, detail=f"length must be one of: {', '.join(STORY_LENGTHS)}")
    if not BANK_SHARE_RANGE[0] <= req.bankShare <= BANK_SHARE_RANGE[1]:
        raise HTTPException(status_code=400, detail=f"bankShare must be between {BANK_SHARE_RANGE[0]} and {BANK_SHARE_RANGE[1]}")
    words = db.scalars(select(Word)).all()
    if not words:
        raise HTTPException(status_code=422, detail="The word bank is empty. Add words before generating a story.")
    theme = (req.name or "").strip() or None
    word_ids = [i for i in (req.wordIds or []) if db.get(Word, i)]
    categories = [c for c in (req.categories or []) if isinstance(c, str)]
    by_id = {w.id: w for w in words}
    selected_words = [by_id[i].french for i in word_ids] + [w.french for w in words if w.category in categories]
    story = Story(
        name=(req.name or "").strip() or f"Histoire {datetime.now():%d/%m/%Y}",
        word_ids=word_ids,
        categories=categories,
    )
    db.add(story)
    db.commit()
    db.refresh(story)
    try:
        # Workflows API: POST /v1/workflows/{workflow_identifier}/execute. The workflow is registered by
        # the worker (apps/worker) when it starts, so the worker must be running for this to succeed.
        execution = client.post(
            f"/workflows/{STORY_WORKFLOW_ID}/execute",
            {
                "deployment_name": STORY_DEPLOYMENT_NAME,
                "input": {
                    "storyId": story.id,
                    "name": story.name,
                    "selectedWords": selected_words,
                    "selectedCategories": categories,
                    "theme": theme,
                    "targetPercent": req.bankShare,
                    "length": req.length,
                    "bank": [
                        {"french": w.french, "english": w.english, "category": w.category, "conjugations": w.conjugations or {}}
                        for w in words
                    ],
                },
            },
        )
        execution_id = execution.get("execution_id") or execution.get("id")
        if not execution_id:
            raise ApiError("Workflow did not return an execution id", body=str(execution)[:300])
        story.execution_id = execution_id
        db.commit()
        db.refresh(story)
    except ApiError as exc:
        message = str(exc)
        if exc.status == 404 and "workflow not found" in (exc.body or "").lower():
            message = (
                f'The story workflow "{STORY_WORKFLOW_ID}" isn\'t registered with Mistral yet. It is registered when '
                "the story worker starts, so start it: uv run --all-packages python -m worker.entrypoints.worker"
            )
        story.status = "failed"
        story.error = message
        story.finished_at = datetime.now(timezone.utc)
        db.commit()
        raise HTTPException(status_code=502, detail=message)
    return {"story": story_to_dict(story)}


def story_to_dict(s: Story) -> dict:
    return {
        "id": s.id,
        "name": s.name,
        "status": s.status,
        "wordIds": s.word_ids,
        "categories": s.categories,
        "title": s.title,
        "text": s.text,
        "bankCoveragePercent": s.bank_coverage_percent,
        "readingId": s.reading_id,
        "executionId": s.execution_id,
        "error": s.error,
        "createdAt": s.created_at.isoformat(),
        "finishedAt": s.finished_at.isoformat() if s.finished_at else None,
    }


@app.get("/api/stories")
def list_stories(db: Session = Depends(get_db)):
    stories = db.scalars(select(Story).order_by(Story.created_at.desc())).all()
    return {"stories": [story_to_dict(s) for s in stories]}


@app.delete("/api/stories/{story_id}", status_code=204)
def delete_story(story_id: str, db: Session = Depends(get_db)):
    """Delete a story together with the reading it was saved as. A story still being written can be
    deleted too: the worker notices it's gone and doesn't save anything."""
    story = db.get(Story, story_id)
    if not story:
        raise HTTPException(status_code=404, detail="Story not found")
    if story.reading_id and (reading := db.get(Reading, story.reading_id)):
        db.delete(reading)
    db.delete(story)
    db.commit()
    return None


@app.get("/api/stories/{story_id}")
def get_story(story_id: str, db: Session = Depends(get_db)):
    story = db.get(Story, story_id)
    if not story:
        raise HTTPException(status_code=404, detail="Story job not found")
    return {"story": story_to_dict(story)}


if __name__ == "__main__":
    import uvicorn

    init_db()
    uvicorn.run(app, host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", "8000")))
