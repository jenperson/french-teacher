import os
import sys

os.environ.setdefault("MISTRAL_API_KEY", "test-key")

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool



from api import db as db_module
from api import main as api_main


@pytest.fixture()
def client(monkeypatch):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    db_module.Base.metadata.create_all(engine)

    def override_get_db():
        session = Session(engine)
        try:
            yield session
        finally:
            session.close()

    monkeypatch.setattr(db_module, "engine", engine)
    monkeypatch.setattr(api_main, "get_session", lambda: Session(engine))
    api_main.app.dependency_overrides[api_main.get_db] = override_get_db

    class FakeMistral:
        def ocr_process_image(self, image):
            return "Bonjour le monde"

        def speech(self, text, pace, voice_id=None):
            assert pace in api_main.PACES
            self.last_speech = text
            return {"audio": "QUJD", "mime": "audio/mpeg"}

        def transcribe(self, audio_base64, filename="recording.webm", language="fr"):
            return {"text": "Bonjour le monde", "segments": []}

        def post(self, path, body):
            if path == "/chat/completions":
                assert body["response_format"] == {"type": "json_object"}
                return {"choices": [{"message": {"content": '{"lemma": "manger", "english": "eats", "partOfSpeech": "verb", "note": "present"}'}}]}
            if path == "/workflows/french-teacher-story/execute":
                assert set(body) == {"input", "deployment_name"} and body["deployment_name"] == "french-teacher"
                return {"execution_id": "exec-1", "workflow_name": "french-teacher-story"}
            raise AssertionError(path)

    class FakeRunner:
        def analyze_words(self, words):
            return {"entries": [{"french": w.lower(), "english": "translation", "category": "greetings", "isVerb": False, "conjugations": {}} for w in words]}

    monkeypatch.setattr(api_main, "client", FakeMistral())
    monkeypatch.setattr(api_main, "runner", FakeRunner())
    api_main.init_db()
    with TestClient(api_main.app) as c:
        yield c
    api_main.app.dependency_overrides.clear()


def test_health(client):
    assert client.get("/api/health").json() == {"ok": True}


def test_scan_validation(client):
    r = client.post("/api/scan", json={"image": "nope"})
    assert r.status_code == 400
    r = client.post("/api/scan", json={"image": "data:image/png;base64,AAAA"})
    assert r.status_code == 200
    assert r.json()["text"] == "Bonjour le monde"


def test_tts_pace_validation(client):
    r = client.post("/api/tts", json={"text": "bonjour", "pace": "ludicrous"})
    assert r.status_code == 400
    r = client.post("/api/tts", json={"text": "bonjour"})
    assert r.status_code == 200
    assert r.json()["mime"] == "audio/mpeg"


def test_word_lifecycle(client):
    r = client.post("/api/words", json={"text": "Bonjour"})
    assert r.status_code == 201
    wid = r.json()["word"]["id"]
    assert client.post("/api/words", json={"text": "bonjour"}).json()["alreadyExisted"] is True
    for _ in range(20):
        assert client.post(f"/api/words/{wid}/progress", json={"direction": "en-to-fr", "correct": True}).status_code == 200
        assert client.post(f"/api/words/{wid}/progress", json={"direction": "fr-to-en", "correct": True}).status_code == 200
    word = client.get("/api/words").json()["words"][0]
    assert word["completed"] is True
    assert client.post(f"/api/words/{wid}/progress", json={"direction": "bad", "correct": True}).status_code == 400
    assert client.delete(f"/api/words/{wid}").status_code == 204


def test_readings_crud(client):
    r = client.post("/api/readings", json={"name": "Ma lecture", "text": "Bonjour."})
    assert r.status_code == 201
    rid = r.json()["reading"]["id"]
    assert client.get(f"/api/readings/{rid}").json()["reading"]["name"] == "Ma lecture"
    assert client.put(f"/api/readings/{rid}", json={"text": "Bonjour le monde."}).json()["reading"]["text"] == "Bonjour le monde."
    assert client.delete(f"/api/readings/{rid}").status_code == 204
    assert client.get(f"/api/readings/{rid}").status_code == 404


def test_flashcards_validation(client):
    assert client.post("/api/flashcards", json={"mode": "random", "count": 20}).status_code == 422
    for w in ["un", "deux", "trois", "quatre", "cinq", "six"]:
        client.post("/api/words", json={"text": w})
    ids = [w["id"] for w in client.get("/api/words").json()["words"]]
    assert client.post("/api/flashcards", json={"mode": "select", "wordIds": ["x"]}).status_code == 400
    r = client.post("/api/flashcards", json={"mode": "select", "count": 50, "wordIds": ids})
    assert r.status_code == 200
    assert r.json()["count"] == 6
    assert r.json()["limits"]["max"] == 50


def test_transcribe_aligns(client):
    r = client.post("/api/transcribe", json={"audio": "data:audio/webm;base64,AAAA", "expectedText": "Bonjour le monde"})
    assert r.status_code == 200
    assert all(w["status"] == "correct" for w in r.json()["words"])


def test_story_starts_workflow(client):
    for w in ["un", "deux"]:
        client.post("/api/words", json={"text": w})
    r = client.post("/api/stories", json={"name": "Test"})
    assert r.status_code == 202
    story = r.json()["story"]
    assert story["status"] == "running"
    assert story["executionId"] == "exec-1"


def test_add_words_batch(client):
    client.post("/api/words", json={"text": "pomme"})
    r = client.post("/api/words/batch", json={"texts": ["Pomme", "pain", "maison", "pain", "  "]})
    assert r.status_code == 201
    body = r.json()
    assert sorted(w["french"] for w in body["added"]) == ["maison", "pain"]
    assert [w["french"] for w in body["alreadyExisted"]] == ["pomme"]
    assert len(client.get("/api/words").json()["words"]) == 3
    assert client.post("/api/words/batch", json={"texts": []}).status_code == 400
    assert client.post("/api/words/batch", json={"texts": [f"mot{chr(97 + i % 26)}{chr(97 + i // 26)}" for i in range(101)]}).status_code == 400


def test_tts_single_word_is_quoted(client):
    client.post("/api/tts", json={"text": "matin", "pace": "slow"})
    assert api_main.client.last_speech == "« matin »"
    client.post("/api/tts", json={"text": "Ce matin", "pace": "slow"})
    assert api_main.client.last_speech == "Ce matin"


def test_extract_json_ignores_thinking_chunks():
    from api.agents import extract_json

    content = [
        {"type": "thinking", "thinking": [{"type": "text", "text": "maybe {not json}"}]},
        {"type": "text", "text": '```json\n{"entries": []}\n```'},
    ]
    assert extract_json(content) == {"entries": []}
    assert extract_json('{"a": 1}') == {"a": 1}


def test_story_reports_missing_worker(client, monkeypatch):
    from api.mistral_client import ApiError

    client.post("/api/words", json={"text": "pomme"})

    def not_registered(path, body):
        raise ApiError("failed", status=404, body='{"detail":"Workflow not found"}')

    monkeypatch.setattr(api_main.client, "post", not_registered)
    r = client.post("/api/stories", json={})
    assert r.status_code == 502
    assert "worker" in r.json()["detail"]
    story = client.get("/api/stories").json()["stories"][0]
    assert story["status"] == "failed" and "worker" in story["error"]


def test_translate(client):
    r = client.post("/api/translate", json={"word": "mange", "sentence": "Elle mange une pomme."})
    assert r.status_code == 200
    assert r.json() == {"word": "mange", "lemma": "manger", "english": "eats", "partOfSpeech": "verb", "note": "present"}
    assert client.post("/api/translate", json={"word": "  "}).status_code == 400


def test_story_options_are_validated_and_passed_to_the_workflow(client, monkeypatch):
    client.post("/api/words", json={"text": "pomme"})
    sent = {}

    def capture(path, body):
        sent.update(body)
        return {"execution_id": "exec-2"}

    monkeypatch.setattr(api_main.client, "post", capture)
    r = client.post("/api/stories", json={"name": "Au marché", "bankShare": 25, "length": "short"})
    assert r.status_code == 202
    assert sent["input"]["theme"] == "Au marché"
    assert sent["input"]["targetPercent"] == 25 and sent["input"]["length"] == "short"
    client.post("/api/stories", json={})
    assert sent["input"]["theme"] is None and sent["input"]["targetPercent"] == 50 and sent["input"]["length"] == "medium"
    assert client.post("/api/stories", json={"length": "epic"}).status_code == 400
    assert client.post("/api/stories", json={"bankShare": 100}).status_code == 400


def _completed_story_with_reading(client):
    from api.db import Reading, Story

    session = api_main.get_session()
    reading = Reading(name="Le bon Podcast avec Fred", text="Bonjour")
    session.add(reading)
    session.flush()
    story = Story(name="Le bon Podcast avec Fred", status="completed", reading_id=reading.id, text="Bonjour")
    session.add(story)
    session.commit()
    ids = story.id, reading.id
    session.close()
    return ids


def test_deleting_a_reading_removes_its_story(client):
    story_id, reading_id = _completed_story_with_reading(client)
    assert client.delete(f"/api/readings/{reading_id}").status_code == 204
    assert client.get(f"/api/stories/{story_id}").status_code == 404
    assert client.get("/api/stories").json()["stories"] == []


def test_deleting_a_story_removes_its_reading(client):
    story_id, reading_id = _completed_story_with_reading(client)
    assert client.delete(f"/api/stories/{story_id}").status_code == 204
    assert client.get(f"/api/readings/{reading_id}").status_code == 404
    assert client.delete(f"/api/stories/{story_id}").status_code == 404
