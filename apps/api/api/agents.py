import json
import os
import re

from .align import bank_coverage_percent, normalize_word

DEFAULT_MODEL = os.environ.get("MISTRAL_MODEL", "mistral-large-4")

WORD_BANK_AGENT = {
    "name": "french-teacher-word-bank-agent",
    "description": "Categorizes French words, translates them to English, and expands verbs into conjugations grouped by tense.",
    "instructions": """You are the word bank agent of a French learning app.
Given one or more French words, return ONLY a JSON object (no markdown fences) of this shape:
{
  "entries": [
    {
      "french": "<the word or lemma in French, lowercase>",
      "english": "<English translation>",
      "category": "<one short category, e.g. food, travel, verbs, family, emotions, home, work, nature, time, clothing, transport, health, school>",
      "isVerb": true|false,
      "conjugations": { "<tense>": ["<form>", ...] }
    }
  ]
}
Rules:
- If the input is a verb (including an already-conjugated form), set isVerb true, use the infinitive as "french", and fill conjugations for ALL these tenses: présent, imparfait, passé composé, futur simple, conditionnel présent, impératif, subjonctif présent.
- If it is not a verb, set isVerb false and conjugations {}.
- Category must be a single lowercase word or short phrase.
- Never include any text outside the JSON object.""",
}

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


def content_text(content) -> str:
    """Message content is either a string or a list of chunks (e.g. a "thinking" chunk followed by
    "text" chunks, as returned by reasoning models). Only the "text" chunks are the answer."""
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    return "".join(c.get("text", "") for c in content if isinstance(c, dict) and c.get("type") == "text")


def extract_json(text) -> dict:
    cleaned = content_text(text).strip()
    cleaned = re.sub(r"^```(?:json)?", "", cleaned, flags=re.I).strip()
    cleaned = re.sub(r"```$", "", cleaned).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise AgentError(f"Agent did not return a JSON object: {cleaned[:300]}")
    try:
        return json.loads(cleaned[start : end + 1])
    except json.JSONDecodeError as err:
        raise AgentError(f"Agent returned invalid JSON: {err}") from err


class AgentRunner:
    """Runs agents through the hosted Agents API, executing tool calls server-side."""

    def __init__(self, client, model: str = DEFAULT_MODEL):
        self.client = client
        self.model = model
        self._agent_ids: dict[str, str] = {}

    def _ensure_agent(self, spec: dict) -> str:
        if spec["name"] in self._agent_ids:
            return self._agent_ids[spec["name"]]
        try:
            listing = self.client.get("/agents?page_size=100")
            # GET /v1/agents returns a plain list (older responses wrapped it as {"data": [...]}).
            agents = listing if isinstance(listing, list) else listing.get("data", [])
            for a in agents:
                if a.get("name") == spec["name"]:
                    self._agent_ids[spec["name"]] = a["id"]
                    return a["id"]
        except Exception:
            pass
        created = self.client.post(
            "/agents",
            {
                "model": self.model,
                "name": spec["name"],
                "description": spec["description"],
                "instructions": spec["instructions"],
                **({"tools": spec["tools"]} if spec.get("tools") else {}),
            },
        )
        self._agent_ids[spec["name"]] = created["id"]
        return created["id"]

    def run(self, spec: dict, user_message: str, tool_handlers: dict | None = None, max_tool_rounds: int = 6) -> dict:
        agent_id = self._ensure_agent(spec)
        messages = [{"role": "user", "content": user_message}]
        for _ in range(max_tool_rounds + 1):
            res = self.client.post("/agents/completions", {"agent_id": agent_id, "messages": messages})
            choice = (res.get("choices") or [None])[0]
            if not choice:
                raise AgentError("Agent returned no choices")
            msg = choice["message"]
            tool_calls = msg.get("tool_calls") or []
            if tool_calls:
                messages.append({"role": "assistant", "content": content_text(msg.get("content")), "tool_calls": tool_calls})
                for call in tool_calls:
                    handler = (tool_handlers or {}).get(call["function"]["name"])
                    if handler is None:
                        raise AgentError(f'Agent requested unknown tool "{call["function"]["name"]}"')
                    args = json.loads(call["function"].get("arguments") or "{}")
                    messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": call["id"],
                            "name": call["function"]["name"],
                            "content": json.dumps(handler(args)),
                        }
                    )
                continue
            return extract_json(msg.get("content"))
        raise AgentError("Agent exceeded the maximum number of tool-call rounds")

    def analyze_words(self, words: list[str]) -> dict:
        return self.run(WORD_BANK_AGENT, f"Analyze these French words and return the JSON object: {json.dumps(words)}")

    def generate_story(self, bank: list[dict], selected_words: list[str], selected_categories: list[str]) -> dict:
        user_message = "\n".join(
            [
                f"Word bank: {json.dumps(bank)}",
                f"Selected words to include: {json.dumps(selected_words)}" if selected_words else "No specific words selected.",
                f"Selected categories to draw from: {json.dumps(selected_categories)}" if selected_categories else "No specific categories selected.",
                "Write the story, call verify_bank_coverage, revise if needed, then return the final JSON object.",
            ]
        )
        bank_words = [w["french"] for w in bank]
        return self.run(
            STORY_AGENT,
            user_message,
            tool_handlers={
                "verify_bank_coverage": lambda args: {
                    "bankCoveragePercent": bank_coverage_percent(args.get("story", ""), args.get("bankWords") or bank_words)
                }
            },
        )


def normalize_french(w: str) -> str:
    return normalize_word(w)
