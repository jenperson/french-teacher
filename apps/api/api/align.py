import re
import unicodedata

WORD_RE = re.compile(r"[A-Za-zÀ-ÿœæç'’-]+")


def normalize_word(w: str) -> str:
    w = unicodedata.normalize("NFD", (w or "").lower())
    w = re.sub(r"[̀-ͯ]", "", w)
    w = re.sub(r"[^a-zœæç'’-]", "", w)
    return w.strip("'’-")


def tokenize_words(text: str) -> list[dict]:
    words = []
    for m in WORD_RE.finditer(text):
        words.append(
            {"index": len(words), "raw": m.group(0), "normalized": normalize_word(m.group(0)), "start": m.start(), "end": m.end()}
        )
    return words


def _levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def _similarity(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    return 1 - _levenshtein(a, b) / max(len(a), len(b))


CORRECT_THRESHOLD = 0.85
MAX_SKIP = 3  # never resync more than this many words ahead (in the text or in what was said)
SPLIT_RE = re.compile(r"[^\s\-]+")  # pronunciation check compares hyphen parts separately (allez-vous)


def _pron_words(text: str) -> list[dict]:
    """Words for the pronunciation check, with character offsets. Hyphenated words are split, because the
    transcription often writes "allez-vous" as "allez vous"."""
    words = []
    for m in WORD_RE.finditer(text or ""):
        for part in SPLIT_RE.finditer(m.group(0)):
            norm = normalize_word(part.group(0))
            if norm:
                start = m.start() + part.start()
                words.append({"raw": part.group(0), "normalized": norm, "start": start, "end": start + len(part.group(0))})
    return words


def sound_key(word: str) -> str:
    """Rough "sounds the same" key for French word endings, which are often silent: the transcription
    may write a homophone ("finis" for "fini", "parlez" for "parler"), and the check can't hear the
    difference either, so it shouldn't count against the reader."""
    w = normalize_word(word)
    if len(w) > 4 and w.endswith("ent"):
        w = w[:-3]  # ils parlent -> parl
    if len(w) > 3 and w[-2:] in ("er", "ez"):
        w = w[:-2] + "e"  # parler / parlez -> parle (same final sound as parle)
    w = re.sub(r"(?<=.)[sxtdz]+$", "", w)  # finis / finit -> fini, as -> a
    if len(w) > 2 and w.endswith("e"):
        w = w[:-1]  # parle / parles -> parl
    return w


def _same_word(expected: str, spoken: str) -> bool:
    if _similarity(expected, spoken) >= CORRECT_THRESHOLD:
        return True
    a, b = sound_key(expected), sound_key(spoken)
    return len(a) >= 1 and a == b


def align_transcript(expected_text: str, transcript: str) -> list[dict]:
    """Compare what was said with the text strictly in order, word by word, from the top.

    Walk both lists together. If the next spoken word matches the next text word, it's "correct" and both
    advance. If not, try to resync, looking at most MAX_SKIP words ahead:
      - the reader skipped up to MAX_SKIP text words (they become "skipped"), or
      - the reader said up to MAX_SKIP extra words (ignored).
    A resync only counts if the word after it matches too, so a short word ("je", "et") said in the wrong
    place can't make the check jump ahead. Otherwise the text word was said wrong ("needs-practice") and
    both advance by one. When the spoken words run out, the rest of the text is "not-read".

    Results carry `start`/`end` character offsets into `expected_text` so the client highlights exactly
    those words regardless of its own tokenization.
    """
    expected = _pron_words(expected_text)
    spoken = [w["normalized"] for w in _pron_words(transcript)]

    def match(i: int, j: int) -> bool:
        return i < len(expected) and j < len(spoken) and _same_word(expected[i]["normalized"], spoken[j])

    def confirmed(i: int, j: int) -> bool:
        """i/j match, and so does the next pair (or one of the lists ends there)."""
        return match(i, j) and (i + 1 >= len(expected) or j + 1 >= len(spoken) or match(i + 1, j + 1))

    status: list[tuple[str, str | None, float]] = [("not-read", None, 0.0)] * len(expected)
    i = j = 0
    while i < len(expected) and j < len(spoken):
        if match(i, j):
            status[i] = ("correct", spoken[j], round(_similarity(expected[i]["normalized"], spoken[j]), 2))
            i, j = i + 1, j + 1
            continue
        resync = None
        for k in range(1, MAX_SKIP + 1):
            if confirmed(i + k, j):  # skipped k text words
                resync = ("skip", k)
                break
            if confirmed(i, j + k):  # said k extra words
                resync = ("extra", k)
                break
        if resync and resync[0] == "skip":
            for s_i in range(i, i + resync[1]):
                status[s_i] = ("skipped", None, 0.0)
            i += resync[1]
        elif resync:
            j += resync[1]
        else:
            status[i] = ("needs-practice", spoken[j], round(_similarity(expected[i]["normalized"], spoken[j]), 2))
            i, j = i + 1, j + 1

    return [
        {"index": k, "word": exp["raw"], "start": exp["start"], "end": exp["end"], "spoken": heard, "status": st, "score": score}
        for k, (exp, (st, heard, score)) in enumerate(zip(expected, status))
    ]


def content_words(text: str) -> list[str]:
    return [normalize_word(w) for w in WORD_RE.findall(text) if normalize_word(w)]


def bank_coverage_percent(story: str, bank_words: list[str]) -> int:
    words = content_words(story)
    if not words:
        return 0
    bank = {normalize_word(w) for w in bank_words if normalize_word(w)}
    hits = sum(1 for w in words if w in bank)
    return round(hits / len(words) * 100)
