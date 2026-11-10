from api.align import align_transcript, bank_coverage_percent, normalize_word, tokenize_words


def test_tokenize_normalizes():
    words = tokenize_words("Bonjour, le monde!")
    assert len(words) == 3
    assert words[0]["normalized"] == "bonjour"


def test_perfect_transcript_all_correct():
    result = align_transcript("Le chat dort sur le tapis.", "Le chat dort sur le tapis.")
    assert len(result) == 6
    assert all(w["status"] == "correct" for w in result)


def test_mispronunciation_flagged():
    result = align_transcript("Bonjour, comment allez-vous?", "Bonjour komman talez vou")
    assert any(w["status"] != "correct" for w in result)
    assert all(w["status"] in ("correct", "needs-practice", "missed") for w in result)


def test_missing_words_marked_missed():
    result = align_transcript("Le chat noir dort bien", "le chat dort")
    assert any(w["status"] == "missed" for w in result)


def test_coverage_percent():
    assert bank_coverage_percent("le chat dort", ["le", "chat"]) == 67
    assert bank_coverage_percent("", ["le"]) == 0
    assert normalize_word("Élève") == "eleve"
