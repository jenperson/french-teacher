import base64
import os

API_BASE = "https://api.mistral.ai/v1"
TTS_MODEL = "voxtral-mini-tts-3-0"
STT_MODEL = "voxtral-mini-transcribe-3"
OCR_MODEL = "mistral-ocr-latest"


class ApiError(Exception):
    def __init__(self, message: str, status: int = 502, body: str = ""):
        super().__init__(message)
        self.status = status
        self.body = body


class MistralClient:
    """Thin REST client for the Mistral API (no SDK dependency for transport)."""

    def __init__(self, api_key: str | None, tts_voice_id: str = "voice_592"):
        if not api_key:
            raise ApiError("MISTRAL_API_KEY is not configured. Set it in the environment or .env file.", status=500)
        self.api_key = api_key
        self.tts_voice_id = tts_voice_id

    def _request(self, method: str, path: str, json_body: dict | None = None, form: dict | None = None):
        import httpx

        headers = {"Authorization": f"Bearer {self.api_key}"}
        try:
            if form is not None:
                files = {"file": (form.pop("_filename", "audio.webm"), form.pop("_content", b""), form.pop("_content_type", "application/octet-stream"))}
                res = httpx.request(method, f"{API_BASE}{path}", headers=headers, data=form, files=files, timeout=120)
            else:
                res = httpx.request(method, f"{API_BASE}{path}", headers=headers, json=json_body, timeout=120)
        except httpx.HTTPError as err:
            raise ApiError(f"Mistral API {method} {path} request failed: {err}", status=502) from err
        if res.status_code >= 400:
            raise ApiError(
                f"Mistral API {method} {path} failed with {res.status_code}: {res.text[:500]}",
                status=res.status_code if res.status_code < 500 else 502,
                body=res.text,
            )
        return res.json() if res.content else {}

    def get(self, path: str):
        return self._request("GET", path)

    def post(self, path: str, body: dict):
        return self._request("POST", path, json_body=body)

    def ocr_process_image(self, image_data_url: str) -> str:
        res = self._request(
            "POST",
            "/ocr",
            {"model": OCR_MODEL, "document": {"type": "image_url", "image_url": image_data_url}},
        )
        return "\n\n".join((p.get("markdown") or "") for p in res.get("pages", [])).strip()

    def speech(self, text: str, pace: str, voice_id: str | None = None) -> dict:
        res = self._request(
            "POST",
            "/audio/speech",
            {
                "model": TTS_MODEL,
                "input": f"[pace={pace}]{text}",
                "voice_id": voice_id or self.tts_voice_id,
                "response_format": "mp3",
            },
        )
        if not res.get("audio_data"):
            raise ApiError("TTS response did not include audio_data", body=str(res)[:300])
        return {"audio": res["audio_data"], "mime": "audio/mpeg"}

    def transcribe(self, audio_base64: str, filename: str = "recording.webm", language: str = "fr") -> dict:
        raw = base64.b64decode(audio_base64)
        res = self._request(
            "POST",
            "/audio/transcriptions",
            form={
                "model": STT_MODEL,
                "language": language,
                "timestamp_granularities": "segment",
                "_filename": filename,
                "_content": raw,
                "_content_type": "application/octet-stream",
            },
        )
        return {"text": res.get("text", ""), "segments": res.get("segments", [])}
