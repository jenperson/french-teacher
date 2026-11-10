"""Story agent (hosted Mistral Agent) + bank-coverage verification tool."""

import json
import os
import re
import unicodedata

API_BASE = "https://api.mistral.ai/v1"
DEFAULT_MODEL = os.environ.get("MISTRAL_MODEL", "mistral-large-4")

WORD_RE = re.compile(r"[A-Za-zÀ-ÿœæç'’-]+")


def normalize_word(w: str) -> str:
    w = unicodedata.normalize("NFD", (w or "").lower())
    w = re.sub(r"[̀-ͯ]", "", w)
    w = re.sub(r"[^a-zœæç'’-]", "", w)
    return w.strip("'’-")


def bank_coverage_percent(story: str, bank_words: list[str]) -> int:
    words = [normalize_word(w) for w in WORD_RE.findall(story) if normalize_word(w)]
    if not words:
        return 0
    bank = {normalize_word(w) for w in bank_words if normalize_word(w)}
    hits = sum(1 for w in words if w in bank)
    return round(hits / len(words) * 100)


STORY_AGENT = {
    "name": "french-teacher-story-agent",
    "description": "Writes a short French story that uses at least 50% words from the user word bank, verifying coverage with a tool call.",
    "instructions": """You are the story agent of a French learning app.
You receive: (1) the full word bank as a JSON list of {french, english, category}, and (2) optionally the words or categories the user selected.
Write a short engaging French story (150-300 words) suitable for learners.
Hard requirements:
- At least 50% of the content words in the story must come from the word bank. You may include other words, but every selected word/category word should appear when provided.
- Before finishing, you MUST call the verify_bank_coverage tool with the story text and the bank words, and check the returned coverage percentage.
- If coverage is below 50%, rewrite the story and call the tool again. Repeat until coverage >= 50%.
When done, return ONLY a JSON object (no markdown fences):
{
  "title": "<French title>",
  "story": "<the story in French>",
  "bankCoveragePercent": <number reported by the tool>
}""",
    "tools": [
        {
            "type": "function",
            "function": {
                "name": "verify_bank_coverage",
                "description": "Counts how many of the story content words appear in the word bank and returns the coverage percentage.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "story": {"type": "string", "description": "The full story text in French."},
                        "bankWords": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "Lowercase French bank words (lemmas) to check against.",
                        },
                    },
                    "required": ["story", "bankWords"],
                },
            },
        }
    ],
}


class AgentError(Exception):
    pass


def _extract_json(text: str) -> dict:
    cleaned = re.sub(r"^```(?:json)?", "", (text or "").strip(), flags=re.I).strip()
    cleaned = re.sub(r"```$", "", cleaned).strip()
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start == -1 or end <= start:
        raise AgentError(f"Agent did not return a JSON object: {cleaned[:300]}")
    return json.loads(cleaned[start : end + 1])


class StoryAgentRunner:
    def __init__(self, api_key: str | None, model: str = DEFAULT_MODEL):
        if not api_key:
            raise AgentError("MISTRAL_API_KEY is not configured in the worker")
        self.api_key = api_key
        self.model = model
        self._agent_id: str | None = None

    def _request(self, method: str, path: str, body: dict | None = None) -> dict:
        import httpx

        res = httpx.request(
            method,
            f"{API_BASE}{path}",
            headers={"Authorization": f"Bearer {self.api_key}"},
            json=body,
            timeout=180,
        )
        if res.status_code >= 400:
            raise AgentError(f"Mistral API {method} {path} failed with {res.status_code}: {res.text[:500]}")
        return res.json() if res.content else {}

    def _ensure_agent(self) -> str:
        if self._agent_id:
            return self._agent_id
        listing = self._request("GET", "/agents")
        for a in listing.get("data", []):
            if a.get("name") == STORY_AGENT["name"]:
                self._agent_id = a["id"]
                return self._agent_id
        created = self._request(
            "POST",
            "/agents",
            {
                "model": self.model,
                "name": STORY_AGENT["name"],
                "description": STORY_AGENT["description"],
                "instructions": STORY_AGENT["instructions"],
                "tools": STORY_AGENT["tools"],
            },
        )
        self._agent_id = created["id"]
        return self._agent_id

    def generate(self, bank: list[dict], selected_words: list[str], selected_categories: list[str]) -> dict:
        agent_id = self._ensure_agent()
        user_message = "\n".join(
            [
                f"Word bank: {json.dumps(bank)}",
                f"Selected words to include: {json.dumps(selected_words)}" if selected_words else "No specific words selected.",
                f"Selected categories to draw from: {json.dumps(selected_categories)}" if selected_categories else "No specific categories selected.",
                "Write the story, call verify_bank_coverage, revise if needed, then return the final JSON object.",
            ]
        )
        messages = [{"role": "user", "content": user_message}]
        bank_words = [w["french"] for w in bank]
        for _ in range(7):
            res = self._request("POST", "/agents/completions", {"agent_id": agent_id, "messages": messages})
            choice = (res.get("choices") or [None])[0]
            if not choice:
                raise AgentError("Agent returned no choices")
            msg = choice["message"]
            tool_calls = msg.get("tool_calls") or []
            if tool_calls:
                messages.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": tool_calls})
                for call in tool_calls:
                    if call["function"]["name"] != "verify_bank_coverage":
                        raise AgentError(f'Agent requested unknown tool "{call["function"]["name"]}"')
                    args = json.loads(call["function"].get("arguments") or "{}")
                    result = {"bankCoveragePercent": bank_coverage_percent(args.get("story", ""), args.get("bankWords") or bank_words)}
                    messages.append(
                        {"role": "tool", "tool_call_id": call["id"], "name": call["function"]["name"], "content": json.dumps(result)}
                    )
                continue
            return _extract_json(msg.get("content") or "")
        raise AgentError("Agent exceeded the maximum number of tool-call rounds")
