import xml.etree.ElementTree as ET

from app.lyrics import TextBox
from app.pagelyrics import add_lyrics, find_title, set_title, split_systems

WIDTH = 1000


def note(x, y, position="upper", slur="_"):
    return {
        "rhythm": "note_4",
        "pitch": "C4",
        "slur": slur,
        "position": position,
        "xy": [x, y],
    }


def page_xml(notes: int, with_rest: bool = True) -> ET.Element:
    body = "".join("<note><pitch/></note>" for _ in range(notes))
    rest = "<note><rest/></note>" if with_rest else ""
    return ET.fromstring(
        f'<score-partwise><part id="P1"><measure number="1">{rest}{body}</measure></part>'
        '<part id="P2"><measure number="1"><note><pitch/></note></measure></part></score-partwise>'
    )


def words(root: ET.Element) -> list[tuple[str, str, str]]:
    return [
        (
            n.findtext("lyric/text"),
            n.findtext("lyric/syllabic"),
            n.find("lyric").get("number"),
        )
        for n in root.find("part").iter("note")
        if n.find("lyric") is not None
    ]


def symbols(voice_x):
    voice = [note(x, 100) for x in voice_x] + [
        {"rhythm": "barline", "pitch": "", "slur": "", "position": "", "xy": None}
    ]
    below = [note(x, 400) for x in voice_x]
    return [voice, below]


def test_puts_each_syllable_on_the_note_above_it():
    root = page_xml(3)
    boxes = [
        TextBox("Strum-", 90, 190, 130, 150),
        TextBox("ming", 280, 330, 130, 150),
    ]
    added = add_lyrics(root, symbols([100, 200, 300]), boxes, WIDTH)
    assert added == 2
    assert words(root) == [("Strum", "begin", "1"), ("ming", "end", "1")]


def test_leaves_the_page_alone_when_notes_do_not_match():
    root = page_xml(4)  # 4 notes in the XML, 3 recognised
    boxes = [TextBox("la", 90, 110, 130, 150)]
    assert add_lyrics(root, symbols([100, 200, 300]), boxes, WIDTH) == -1
    assert words(root) == []


def test_ignores_text_that_is_not_between_the_staves():
    root = page_xml(2)
    boxes = [TextBox("Title", 90, 190, 20, 40), TextBox("la", 90, 110, 130, 150)]
    assert add_lyrics(root, symbols([100, 200]), boxes, WIDTH) == 1


def test_splits_staves_into_systems_at_each_new_line():
    staff = [
        note(1, 1),
        {"rhythm": "newline", "pitch": "", "slur": "", "position": "", "xy": None},
        note(2, 2),
    ]
    assert [[i for i, _ in s] for s in split_systems(staff)] == [[0], [1]]


def staff_with_dots(real_x, dots_x):
    """A voice staff with real notes on the staff and chord diagram dots far above it."""
    mark = {
        "rhythm": "barline",
        "pitch": "",
        "slur": "",
        "position": "",
        "xy": [0, 100],
    }
    notes = [note(x, 100) for x in real_x] + [note(x, 20) for x in dots_x]
    return [
        sorted(notes, key=lambda n: n["xy"][0]) + [mark],
        [note(x, 400) for x in real_x],
    ]


def test_removes_chord_diagram_dots_and_keeps_lyrics_on_the_real_notes():
    root = page_xml(
        5, with_rest=False
    )  # 3 real notes and 2 dots, as the recogniser reported them
    sym = staff_with_dots([100, 200, 300], [150, 250])
    boxes = [TextBox("one", 90, 110, 130, 150), TextBox("two", 290, 310, 130, 150)]
    added = add_lyrics(root, sym, boxes, WIDTH)
    assert added == 2
    notes = root.find("part").findall(".//note")
    assert len(notes) == 3
    assert [n.findtext("lyric/text") for n in notes] == ["one", None, "two"]


def test_chord_members_take_no_syllable_and_keep_the_chord_tag_valid():
    root = ET.fromstring(
        '<score-partwise><part id="P1"><measure number="1">'
        "<note><pitch/></note><note><chord/><pitch/></note><note><pitch/></note>"
        '</measure></part><part id="P2"/></score-partwise>'
    )
    sym = symbols([100, 100, 200])
    boxes = [TextBox("la", 90, 110, 130, 150), TextBox("di", 190, 210, 130, 150)]
    assert add_lyrics(root, sym, boxes, WIDTH) == 2
    texts = [n.findtext("lyric/text") for n in root.find("part").iter("note")]
    assert texts == ["la", None, "di"]


def test_removing_the_first_note_of_a_chord_promotes_the_next_one():
    root = ET.fromstring(
        '<score-partwise><part id="P1"><measure number="1">'
        "<note><pitch/></note><note><pitch/></note><note><chord/><pitch/></note>"
        '</measure></part><part id="P2"/></score-partwise>'
    )
    sym = staff_with_dots([100], [200, 200])
    # the recogniser saw: real note, dot, dot (as a chord on the dot)
    sym[0] = [note(100, 100), note(200, 20), note(200, 20), sym[0][-1]]
    add_lyrics(root, sym, [TextBox("la", 90, 110, 130, 150)], WIDTH)
    kept = root.find("part").findall(".//note")
    assert len(kept) == 1


def test_matches_notes_by_pitch_when_a_two_voice_bar_swaps_their_order():
    from app.pagelyrics import match_notes

    def sym(pitch):
        return {"pitch": pitch}

    def xml(step, octave):
        return ET.fromstring(
            f"<note><pitch><step>{step}</step><octave>{octave}</octave></pitch></note>"
        )

    symbols = [sym("G4"), sym("A5"), sym("C4"), sym("D4")]
    notes = [xml("G", 4), xml("C", 4), xml("A", 5), xml("D", 4)]
    assert match_notes(symbols, notes) == [0, 2, 1, 3]


def test_never_removes_notes_from_a_page_without_lyrics():
    root = page_xml(5, with_rest=False)
    sym = staff_with_dots([100, 200, 300], [150, 250])  # high notes, but no words
    assert add_lyrics(root, sym, [], WIDTH) == 0
    assert len(root.find("part").findall(".//note")) == 5


def test_leaves_a_piano_staff_alone():
    root = page_xml(5, with_rest=False)
    measure = root.find("part/measure")
    measure.insert(0, ET.fromstring("<attributes><staves>2</staves></attributes>"))
    sym = staff_with_dots([100, 200, 300], [150, 250])
    boxes = [TextBox("cresc", 90, 110, 130, 150)]
    assert add_lyrics(root, sym, boxes, WIDTH) == -1
    assert len(root.find("part").findall(".//note")) == 5
    assert words(root) == []


def test_takes_the_highest_of_the_largest_centred_lines_as_the_title():
    boxes = [
        TextBox("2", 80, 95, 20, 40),
        TextBox("「怪獣」Kaiju", 370, 620, 50, 108),
        TextBox("Opening theme of the anime", 150, 850, 110, 167),
        TextBox("Composer Name", 800, 980, 120, 142),
        TextBox("Big text between the staves", 200, 800, 450, 520),
    ]
    sym = symbols([100, 200])  # music starts at y = 100
    sym = [[{**s, "xy": s["xy"] and [s["xy"][0], s["xy"][1] + 200]} for s in sym[0]]]
    assert find_title(sym, boxes, WIDTH) == "「怪獣」Kaiju"
    assert find_title(sym, boxes[:1], WIDTH) == ""


def test_writes_the_title_into_an_empty_or_missing_work():
    for xml in (
        "<score-partwise><work><work-title/></work></score-partwise>",
        "<score-partwise/>",
    ):
        root = ET.fromstring(xml)
        set_title(root, "Kaiju")
        assert root.findtext("work/work-title") == "Kaiju"
