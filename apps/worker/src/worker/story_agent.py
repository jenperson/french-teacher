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


# Function words never count toward coverage (they are ~half of any French text and never in a bank).
STOPWORDS = {
    normalize_word(w)
    for w in """le la les l un une des du de d au aux a à et ou mais donc or ni car je j tu il elle on nous vous
    ils elles me m te t se s lui leur leurs y en ce c cet cette ces mon ma mes ton ta tes son sa ses notre nos
    votre vos qui que qu quoi dont où ne n pas plus très dans sur sous avec pour par sans chez vers entre comme
    si aussi bien tout tous toute toutes est sont était""".split()
}
ARTICLES = re.compile(r"^(?:le|la|les|un|une|des|l'|l’)\s*", re.I)
ELISION = re.compile(r"^(?:l|d|j|m|n|s|t|c|qu|jusqu|lorsqu|puisqu)['’]")


def _story_key(w: str) -> str:
    return normalize_word(ELISION.sub("", (w or "").lower()))


def bank_forms(bank: list) -> set[str]:
    """Every form the bank "knows": headword without article, plus the last word of each conjugated form
    ("je mange" -> "mange", "j'ai mangé" -> "mangé"), so inflected verbs in the story count."""
    forms: set[str] = set()
    for entry in bank:
        if isinstance(entry, str):
            entry = {"french": entry}
        head = ARTICLES.sub("", (entry.get("french") or "").strip())
        for part in head.split():
            forms.add(_story_key(part))
        for conj in (entry.get("conjugations") or {}).values():
            for form in conj or []:
                last = (form or "").split()[-1:] or [""]
                forms.add(_story_key(last[0]))
    forms.discard("")
    return forms - STOPWORDS


def coverage_report(story: str, forms: set[str]) -> dict:
    """Share of the story's content words (function words excluded) that are bank words."""
    content = [k for k in (_story_key(w) for w in WORD_RE.findall(story or "")) if k and k not in STOPWORDS]
    hits = [k for k in content if k in forms]
    pct = round(len(hits) / len(content) * 100) if content else 0
    return {"bankCoveragePercent": pct, "contentWords": len(content), "bankWordHits": len(hits)}


def bank_coverage_percent(story: str, bank_words: list) -> int:
    return coverage_report(story, bank_forms(bank_words))["bankCoveragePercent"]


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


TARGET_PERCENT = 50
MAX_ROUNDS = 8


def story_length_hint(bank_size: int) -> str:
    """A small bank can't cover half of a long story; scale the length to the bank."""
    if bank_size < 15:
        return f"The bank is small ({bank_size} words): write a very short story of 40-80 words, reusing bank words often."
    if bank_size < 40:
        return "Write a short story of 80-150 words."
    return "Write a story of 150-300 words."


def _content_text(content) -> str:
    """Content may be a string or a list of chunks ("thinking" + "text"); only "text" chunks are the answer."""
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    return "".join(c.get("text", "") for c in content if isinstance(c, dict) and c.get("type") == "text")


def _extract_json(text) -> dict:
    cleaned = re.sub(r"^```(?:json)?", "", _content_text(text).strip(), flags=re.I).strip()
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
        listing = self._request("GET", "/agents?page_size=100")
        # GET /v1/agents returns a plain list (older responses wrapped it as {"data": [...]}).
        agents = listing if isinstance(listing, list) else listing.get("data", [])
        for a in agents:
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
                story_length_hint(len(bank)),
                f"Coverage counts content words only (articles, pronouns, prepositions etc. are ignored), and any conjugated form of a bank verb counts. Target: {TARGET_PERCENT}%.",
                "Write the story, call verify_bank_coverage, revise if needed, then return the final JSON object.",
            ]
        )
        messages = [{"role": "user", "content": user_message}]
        forms = bank_forms(bank)
        best: dict | None = None  # best draft seen by the tool, used if the agent never reaches the target
        for _ in range(MAX_ROUNDS):
            res = self._request("POST", "/agents/completions", {"agent_id": agent_id, "messages": messages})
            choice = (res.get("choices") or [None])[0]
            if not choice:
                raise AgentError("Agent returned no choices")
            msg = choice["message"]
            tool_calls = msg.get("tool_calls") or []
            if tool_calls:
                messages.append({"role": "assistant", "content": _content_text(msg.get("content")), "tool_calls": tool_calls})
                for call in tool_calls:
                    if call["function"]["name"] != "verify_bank_coverage":
                        raise AgentError(f'Agent requested unknown tool "{call["function"]["name"]}"')
                    args = json.loads(call["function"].get("arguments") or "{}")
                    draft = args.get("story", "")
                    # Always check against the server-side bank (incl. conjugations), not the agent's word list.
                    result = coverage_report(draft, forms)
                    used = {_story_key(w) for w in WORD_RE.findall(draft)}
                    result["target"] = TARGET_PERCENT
                    result["unusedBankWords"] = [e.get("french") for e in bank if e.get("french") and not (bank_forms([e]) & used)][:40]
                    if result["bankCoveragePercent"] < TARGET_PERCENT:
                        result["advice"] = "Below target: shorten the story, cut non-bank content words, and reuse bank words (any conjugated form counts)."
                    if draft and (best is None or result["bankCoveragePercent"] > best["bankCoveragePercent"]):
                        best = {"story": draft, "bankCoveragePercent": result["bankCoveragePercent"]}
                    messages.append(
                        {"role": "tool", "tool_call_id": call["id"], "name": call["function"]["name"], "content": json.dumps(result)}
                    )
                continue
            final = _extract_json(msg.get("content"))
            # Report the real coverage of the final text rather than the number the agent wrote down.
            final["bankCoveragePercent"] = coverage_report(final.get("story", ""), forms)["bankCoveragePercent"]
            return final
        if best:
            # Never reached the target within the round limit: keep the best draft instead of failing.
            return {"title": None, **best}
        raise AgentError("The story agent did not produce a story")
