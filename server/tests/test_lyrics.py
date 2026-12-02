from app.lyrics import (
    Syllable,
    TextBox,
    VoiceNote,
    align,
    lyric_lines,
    place_lyrics,
    split_box,
)

WIDTH = 1000


def box(text, left, top=100, width=None):
    return TextBox(text, left, left + (width or 10 * len(text)), top, top + 20)


def test_splits_words_and_hyphenated_syllables():
    syllables = split_box(box("Morn- ing light_", 0))
    assert [(s.text, s.hyphen_after) for s in syllables] == [
        ("Morn", True),
        ("ing", False),
        ("light", False),
    ]
    assert syllables[0].x < syllables[1].x < syllables[2].x


def test_drops_verse_numbers_but_keeps_the_word():
    assert [s.text for s in split_box(box("2.I sing", 0))] == ["I", "sing"]
    assert split_box(box("2.", 0)) == []


def test_groups_two_verses_and_ignores_text_outside_the_band():
    boxes = [
        box("two", 50, top=130),
        box("one", 50, top=100),
        box("title", 50, top=10),
        box("88", 90),
    ]
    lines = lyric_lines(boxes, 90, 170, WIDTH)
    assert [[s.text for s in line] for line in lines] == [["one"], ["two"]]


def test_alignment_keeps_order_and_skips_tied_notes():
    notes = [
        VoiceNote(100, 0),
        VoiceNote(150, 0, tie_continuation=True),
        VoiceNote(200, 0),
    ]
    placed = align([Syllable("a", 110), Syllable("b", 160)], notes, WIDTH)
    assert [(i, s.text) for i, s in placed] == [(0, "a"), (2, "b")]


def test_alignment_leaves_unsung_notes_empty():
    notes = [VoiceNote(x, 0) for x in (100, 200, 300, 400)]
    placed = align([Syllable("a", 105), Syllable("b", 395)], notes, WIDTH)
    assert [i for i, _ in placed] == [0, 3]


def test_syllables_beyond_the_available_notes_are_dropped():
    placed = align([Syllable("a", 100), Syllable("b", 102)], [VoiceNote(100, 0)], WIDTH)
    assert len(placed) == 1


def test_places_each_system_separately():
    systems = [[VoiceNote(100, 100)], [VoiceNote(100, 500)], []]
    boxes = [box("first", 80, top=130), box("second", 80, top=530)]
    placed = place_lyrics(systems, [250, 650, 0], boxes, WIDTH)
    assert [[p.syllable.text for p in system] for system in placed] == [
        ["first"],
        ["second"],
        [],
    ]
