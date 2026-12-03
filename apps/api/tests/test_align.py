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
    assert all(w["status"] in ("correct", "needs-practice", "skipped", "not-read") for w in result)


def statuses(result):
    return [(w["word"], w["status"]) for w in result]


def test_skipped_word_in_the_middle_is_flagged():
    result = align_transcript("Le chat noir dort bien", "le chat dort bien")
    assert statuses(result) == [
        ("Le", "correct"), ("chat", "correct"), ("noir", "skipped"), ("dort", "correct"), ("bien", "correct"),
    ]


def test_words_after_stopping_are_not_read():
    result = align_transcript("Le chat noir dort bien", "le chat noir")
    assert [s for _, s in statuses(result)] == ["correct", "correct", "correct", "not-read", "not-read"]


def test_order_matters_not_presence():
    # Every word is "present" in the transcript, but said in the wrong order.
    result = align_transcript("le chat mange la souris", "la souris mange le chat")
    assert any(w["status"] != "correct" for w in result)


def test_mispronounced_word_in_sequence():
    result = align_transcript("Marie mange une pomme", "Marie mange une paume")
    assert statuses(result)[-1] == ("pomme", "needs-practice")
    assert all(s == "correct" for _, s in statuses(result)[:3])


def test_nothing_heard_means_nothing_judged():
    assert all(w["status"] == "not-read" for w in align_transcript("Bonjour le monde", ""))


def test_offsets_point_at_the_words_despite_punctuation():
    text = "Bonjour ! Ça va ? Il est 8 heures — « vite »."
    result = align_transcript(text, "bonjour ça va il est heures vite")
    for w in result:
        assert text[w["start"]:w["end"]] == w["word"]
    assert [w["word"] for w in result] == ["Bonjour", "Ça", "va", "Il", "est", "heures", "vite"]
    assert all(w["status"] == "correct" for w in result)


def test_coverage_percent():
    assert bank_coverage_percent("le chat dort", ["le", "chat"]) == 67
    assert bank_coverage_percent("", ["le"]) == 0
    assert normalize_word("Élève") == "eleve"


CONJUGATION = """Finir
J'ai fini
Tu as fini
Il a fini
Nous avons fini
Présent : je finis, tu finis, il finit"""


def test_compares_word_for_word_and_never_jumps_ahead():
    # The learner's example: "je" for "J'ai" and "to" for "Tu" are wrong; nothing jumps ahead.
    result = align_transcript(CONJUGATION, "Finir je fini to as fini")
    assert statuses(result)[:6] == [
        ("Finir", "correct"), ("J'ai", "needs-practice"), ("fini", "correct"),
        ("Tu", "needs-practice"), ("as", "correct"), ("fini", "correct"),
    ]
    assert all(s == "not-read" for _, s in statuses(result)[6:])


def test_three_wrong_words_in_a_row_are_all_wrong():
    result = align_transcript("un deux trois quatre cinq six sept", "un zut flop paf cinq six sept")
    assert statuses(result) == [
        ("un", "correct"), ("deux", "needs-practice"), ("trois", "needs-practice"), ("quatre", "needs-practice"),
        ("cinq", "correct"), ("six", "correct"), ("sept", "correct"),
    ]


def test_resyncs_after_skipping_up_to_three_words():
    result = align_transcript("un deux trois quatre cinq six sept", "un cinq six sept")
    assert [s for _, s in statuses(result)] == ["correct", "skipped", "skipped", "skipped", "correct", "correct", "correct"]


def test_does_not_skip_more_than_three_words():
    result = align_transcript("un deux trois quatre cinq six sept huit", "un six sept huit")
    # "six" is 4 words ahead: too far to resync, so the words are compared one by one instead.
    assert statuses(result)[1] == ("deux", "needs-practice")
    assert not any(s == "skipped" for _, s in statuses(result))


def test_extra_spoken_word_is_ignored():
    result = align_transcript("le chat dort bien", "le euh chat dort bien")
    assert [s for _, s in statuses(result)] == ["correct", "correct", "correct", "correct"]


def test_hyphenated_words_are_compared_in_parts():
    text = "Comment allez-vous ?"
    result = align_transcript(text, "comment allez vous")
    assert [s for _, s in statuses(result)] == ["correct", "correct", "correct"]
    assert [text[w["start"]:w["end"]] for w in result] == ["Comment", "allez", "vous"]


def test_silent_endings_count_as_the_same_word():
    from api.align import sound_key

    same = [("fini", "finis"), ("fini", "finit"), ("a", "as"), ("parle", "parlent"), ("parler", "parlez"), ("parler", "parlé")]
    different = [("j'ai", "je"), ("tu", "to"), ("fini", "fine"), ("chat", "chien")]
    assert all(sound_key(a) == sound_key(b) for a, b in same)
    assert all(sound_key(a) != sound_key(b) for a, b in different)
    result = align_transcript("Je fini mon pain", "je finis mon pain")
    assert all(w["status"] == "correct" for w in result)
