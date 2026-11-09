import os
import sys

os.environ.setdefault("MISTRAL_API_KEY", "test-key")

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

sys.path.insert(0, os.path.dirname(__file__))

import db as db_module
import main as api_main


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
            return {"audio": "QUJD", "mime": "audio/mpeg"}

        def transcribe(self, audio_base64, filename="recording.webm", language="fr"):
            return {"text": "Bonjour le monde", "segments": []}

        def post(self, path, body):
            if path == "/workflows/executions":
                return {"id": "exec-1"}
            raise AssertionError(path)

    class FakeRunner:
        def analyze_words(self, words):
            return {"entries": [{"french": words[0].lower(), "english": "translation", "category": "greetings", "isVerb": False, "conjugations": {}}]}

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
