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
        words.append({"index": len(words), "raw": m.group(0), "normalized": normalize_word(m.group(0))})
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


def align_transcript(expected_text: str, transcript: str) -> list[dict]:
    expected = [w for w in tokenize_words(expected_text) if w["normalized"]]
    spoken = [w["normalized"] for w in tokenize_words(transcript) if w["normalized"]]
    n, m = len(expected), len(spoken)
    INF = float("inf")
    cost = [[INF] * (m + 1) for _ in range(n + 1)]
    back: list[list[tuple | None]] = [[None] * (m + 1) for _ in range(n + 1)]
    for i in range(n + 1):
        cost[i][0] = i
    for j in range(m + 1):
        cost[0][j] = j
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            sim = _similarity(expected[i - 1]["normalized"], spoken[j - 1])
            candidates = [
                (cost[i - 1][j - 1] + (1 - sim), (i - 1, j - 1, sim)),
                (cost[i - 1][j] + 1, (i - 1, j, None)),
                (cost[i][j - 1] + 1, (i, j - 1, None)),
            ]
            best_cost, best_from = min(candidates, key=lambda c: c[0])
            cost[i][j] = best_cost
            back[i][j] = best_from
    result: list[dict | None] = [None] * n
    i, j = n, m
    while i > 0 or j > 0:
        frm = back[i][j] if i > 0 and j >= 0 else None
        if i > 0 and j > 0 and frm and frm[0] == i - 1 and frm[1] == j - 1:
            sim = frm[2]
            exp = expected[i - 1]
            result[exp["index"]] = {
                "index": exp["index"],
                "word": exp["raw"],
                "spoken": spoken[j - 1],
                "status": "correct" if sim >= 0.85 else "needs-practice",
                "score": round(sim, 2),
            }
            i, j = i - 1, j - 1
        elif i > 0 and (not frm or frm[0] == i - 1):
            exp = expected[i - 1]
            result[exp["index"]] = {"index": exp["index"], "word": exp["raw"], "spoken": None, "status": "missed", "score": 0}
            i -= 1
        else:
            j -= 1
    return [r for r in result if r is not None]


def content_words(text: str) -> list[str]:
    return [normalize_word(w) for w in WORD_RE.findall(text) if normalize_word(w)]


def bank_coverage_percent(story: str, bank_words: list[str]) -> int:
    words = content_words(story)
    if not words:
        return 0
    bank = {normalize_word(w) for w in bank_words if normalize_word(w)}
    hits = sum(1 for w in words if w in bank)
    return round(hits / len(words) * 100)
