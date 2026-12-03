"""Write recognised lyrics into the MusicXML of one page.

homr reads the notes but not the words. It also records where each symbol sits on the
page (see homr_run.py). We read the text with OCR, match each syllable to a note of the
voice staff with lyrics.place_lyrics, then add a <lyric> to that note in the MusicXML.

The notes of the voice staff are matched to the MusicXML by order: the n-th recognised
note is the n-th pitched note of the first part (chord members included). If the counts
differ the page is left alone rather than risking words on the wrong notes.

A piano staff (two staves in one part) is not a voice, so such a page is left as it is,
and notes are only ever removed from a page on which lyrics were found.

The title of the score is read from the top of the first page.

Guitar chord diagrams above the staff are read as rows of notes. They are found by their
distance from the staff, left out of the lyrics, and removed from the MusicXML, which also
puts the bar lengths right again.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from functools import lru_cache
from pathlib import Path
from statistics import median
from typing import Any

from app.lyrics import MIN_CONFIDENCE, Placement, TextBox, VoiceNote, place_lyrics

Symbols = list[list[dict[str, Any]]]

#: Smallest height of a title, as a fraction of the page width.
TITLE_HEIGHT = 0.025
#: Lines almost as tall as the tallest one. The highest of them is the title.
TITLE_RIVALS = 0.85
#: Fallback gap below the voice, as a fraction of the page width, when no staff lies underneath.
NO_STAFF_BELOW = 0.12
#: How far a real note may sit from the middle of its staff (ledger lines included),
#: as a fraction of the page width. Chord diagram dots lie further above the staff.
ABOVE_STAFF = 0.028
BELOW_STAFF = 0.033


def _systems(staff: list[dict[str, Any]]) -> list[dict[str, Any]]:
    systems: list[dict[str, Any]] = [{"notes": [], "others": []}]
    index = 0
    for symbol in staff:
        kind = symbol["rhythm"]
        if kind == "newline":
            systems.append({"notes": [], "others": []})
        elif kind.startswith("note"):
            systems[-1]["notes"].append((index, symbol))
            index += 1
        else:
            systems[-1]["others"].append(symbol)
    return [system for system in systems if system["notes"]]


def split_systems(
    staff: list[dict[str, Any]],
) -> list[list[tuple[int, dict[str, Any]]]]:
    """Split a staff into systems. Each note is (index among all notes of the staff, symbol)."""
    return [system["notes"] for system in _systems(staff)]


def stray_notes(staff: list[dict[str, Any]], width: float) -> set[int]:
    """Indexes of notes too far from their staff to be real, such as chord diagram dots."""
    strays: set[int] = set()
    for system in _systems(staff):
        marks = [
            s["xy"][1]
            for s in system["others"]
            if s["xy"] and s["rhythm"].startswith(("barline", "rest", "clef"))
        ]
        ys = [s["xy"][1] for _, s in system["notes"] if s["xy"]]
        if not ys:
            continue
        centre = median(marks) if marks else median(ys)
        for index, symbol in system["notes"]:
            if not symbol["xy"]:
                continue
            offset = symbol["xy"][1] - centre
            if offset < -ABOVE_STAFF * width or offset > BELOW_STAFF * width:
                strays.add(index)
    return strays


def voice_notes(
    system: list[tuple[int, dict[str, Any]]], skip: set[int] = frozenset()
) -> list[VoiceNote]:
    """The notes of one system. Those in `skip` are marked so that they take no syllable."""
    notes: list[VoiceNote] = []
    previous: dict[str, Any] | None = None
    for index, symbol in system:
        tied = (
            previous is not None
            and "slurStop" in symbol["slur"]
            and "slurStart" in previous["slur"]
            and symbol["pitch"] == previous["pitch"]
        )
        x, y = symbol["xy"] or (0.0, 0.0)
        notes.append(VoiceNote(x, y, tied or index in skip))
        previous = symbol
    return notes


def _first_notes(staff: list[dict[str, Any]]) -> list[list[float]]:
    return [
        [s["xy"][1] for _, s in system if s["xy"] and s["position"].startswith("upper")]
        for system in split_systems(staff)
    ]


def _syllabic(placements: list[Placement]) -> dict[int, str]:
    """For one verse, work out single / begin / middle / end for each syllable."""
    result: dict[int, str] = {}
    continues = False
    for placement in placements:
        joins_next = placement.syllable.hyphen_after
        if continues:
            result[placement.note_index] = "middle" if joins_next else "end"
        else:
            result[placement.note_index] = "begin" if joins_next else "single"
        continues = joins_next
    return result


def pitched_notes(part: ET.Element) -> list[ET.Element]:
    """Every pitched note of a part, in order, chord members included."""
    return [note for note in part.iter("note") if note.find("rest") is None]


def _step_and_octave(pitch: str) -> str:
    digits = "".join(c for c in pitch if c.isdigit())
    return f"{pitch[:1].upper()}{digits}"


def match_notes(
    symbols: list[dict[str, Any]], xml_notes: list[ET.Element]
) -> list[int]:
    """
    For each recognised note, the index of the MusicXML note it became.

    Both lists hold the same notes, but a bar with two voices is written voice by voice,
    so neighbouring notes can swap places. Each note is matched by pitch (ignoring
    sharps and flats, which the recogniser leaves to the key signature) to the nearest
    unused note within a few places, and falls back to the same place.
    """
    window = 6
    used: set[int] = set()
    result: list[int] = []
    for i, symbol in enumerate(symbols):
        wanted = _step_and_octave(symbol["pitch"])
        candidates = [
            j
            for j in range(max(0, i - window), min(len(xml_notes), i + window + 1))
            if j not in used
            and f"{xml_notes[j].findtext('pitch/step') or ''}{xml_notes[j].findtext('pitch/octave') or ''}"
            == wanted
        ]
        j = min(candidates, key=lambda c: abs(c - i)) if candidates else i
        if j in used:
            j = next((k for k in range(len(xml_notes)) if k not in used), i)
        used.add(j)
        result.append(j)
    return result


_TIMED = ("note", "backup", "forward")


def _duration(element: ET.Element) -> int:
    return int(element.findtext("duration") or 0)


def _onsets(measure: ET.Element) -> dict[ET.Element, int]:
    """When each note of a bar starts, counted in divisions from the start of the bar."""
    position = start = 0
    onsets: dict[ET.Element, int] = {}
    for element in measure:
        if element.tag == "note":
            if element.find("chord") is None:
                start = position
                position += _duration(element)
            onsets[element] = start
        elif element.tag == "backup":
            position -= _duration(element)
        elif element.tag == "forward":
            position += _duration(element)
    return onsets


def _timing(tag: str, duration: int, voice: str | None) -> ET.Element:
    element = ET.Element(tag)
    ET.SubElement(element, "duration").text = str(duration)
    if tag == "forward" and voice:
        ET.SubElement(element, "voice").text = voice
    return element


def _retime(measure: ET.Element, onsets: dict[ET.Element, int]) -> None:
    """
    Write a bar again, voice by voice, with new backup and forward steps.

    Each note is put back at the time it had before. Other elements, such as dynamics,
    stay in front of the note they preceded.
    """
    children = list(measure)
    timed = [i for i, child in enumerate(children) if child.tag in _TIMED]
    if not timed:
        return
    first, last = timed[0], timed[-1]
    before: dict[ET.Element, list[ET.Element]] = {}
    waiting: list[ET.Element] = []
    for child in children[first : last + 1]:
        if child.tag == "note":
            before[child], waiting = waiting, []
        elif child.tag not in _TIMED:
            waiting.append(child)
    voices: dict[str | None, list[ET.Element]] = {}
    for child in children[first : last + 1]:
        if child.tag == "note":
            voices.setdefault(child.findtext("voice"), []).append(child)

    body: list[ET.Element] = []
    cursor = 0
    for number, (voice, notes) in enumerate(voices.items()):
        if number and cursor:
            body.append(_timing("backup", cursor, None))
            cursor = 0
        for note in notes:
            if note.find("chord") is None:
                start = onsets[note]
                if start > cursor:
                    body.append(_timing("forward", start - cursor, voice))
                body.extend(before[note])
                body.append(note)
                cursor = start + _duration(note)
            else:
                body.extend(before[note])
                body.append(note)
    for child in children:
        measure.remove(child)
    measure.extend(children[:first] + body + waiting + children[last + 1 :])


def group_voices(measure: ET.Element) -> None:
    """
    Write each voice of a bar in one run.

    The recogniser jumps between voices and staves note by note. That is valid MusicXML,
    but the score viewer then puts notes on the wrong beat.
    """
    onsets = _onsets(measure)
    ends: dict[str | None, int] = {}
    for note, start in onsets.items():
        if note.find("chord") is None:
            voice = note.findtext("voice")
            if start < ends.get(voice, 0):
                return  # notes of one voice overlap: moving them would change the timing
            ends[voice] = start + _duration(note)
    _retime(measure, onsets)


def _remove_notes(part: ET.Element, notes: list[ET.Element]) -> None:
    parents = {child: parent for parent in part.iter() for child in parent}
    measures = {parents[note] for note in notes}
    onsets = {measure: _onsets(measure) for measure in measures}
    for note in notes:
        measure = parents[note]
        children = list(measure)
        following = (
            children[children.index(note) + 1] if note is not children[-1] else None
        )
        if (
            note.find("chord") is None
            and following is not None
            and following.tag == "note"
        ):
            chord = following.find("chord")
            if chord is not None:
                following.remove(chord)
        measure.remove(note)
    for measure in measures:
        for note in measure.iter(
            "note"
        ):  # beams may now be unpaired, and MuseScore beams itself
            for beam in note.findall("beam"):
                note.remove(beam)
        _retime(measure, onsets[measure])


def _has_two_staves(part: ET.Element) -> bool:
    return any((s.text or "").strip() not in ("", "1") for s in part.iter("staves"))


def find_title(symbols: Symbols, boxes: list[TextBox], width: float) -> str:
    """The largest centred line of text above the music, or "" when there is none."""
    music = [s["xy"][1] for staff in symbols for s in staff if s["xy"]]
    if not music:
        return ""
    top = min(music)
    lines = [
        box
        for box in boxes
        if box.bottom < top
        and box.confidence >= MIN_CONFIDENCE
        and box.bottom - box.top >= TITLE_HEIGHT * width
        and 0.25 * width <= (box.left + box.right) / 2 <= 0.75 * width
        and sum(c.isalpha() for c in box.text) >= 2
    ]
    if not lines:
        return ""
    tallest = max(box.bottom - box.top for box in lines)
    rivals = [b for b in lines if b.bottom - b.top >= TITLE_RIVALS * tallest]
    return min(rivals, key=lambda box: box.top).text.strip()


def set_title(root: ET.Element, title: str) -> None:
    work = root.find("work")
    if work is None:
        work = ET.Element("work")
        root.insert(0, work)
    element = work.find("work-title")
    if element is None:
        element = ET.SubElement(work, "work-title")
    element.text = title


def add_lyrics(
    root: ET.Element, symbols: Symbols, boxes: list[TextBox], width: float
) -> int:
    """
    Add <lyric> elements to the first part of `root` and remove stray notes.
    Returns how many lyrics were added, or -1 when the page does not match the recognition.
    """
    parts = root.findall("part")
    if not parts or not symbols or _has_two_staves(parts[0]):
        return -1
    boxes = [box for box in boxes if re.search(r"[A-Za-z]", box.text)]
    voice = symbols[0]
    systems = split_systems(voice)
    xml_notes = pitched_notes(parts[0])
    if not systems or sum(len(s) for s in systems) != len(xml_notes):
        return -1

    strays = stray_notes(voice, width)
    recognised = [symbol for system in systems for _, symbol in system]
    target = match_notes(recognised, xml_notes)
    chord_members = {
        i for i, j in enumerate(target) if xml_notes[j].find("chord") is not None
    }
    skip = strays | chord_members

    # Lyrics sit between the voice and the first notes of the staff underneath.
    underneath = _first_notes(symbols[1]) if len(symbols) > 1 else []
    if len(underneath) != len(systems):
        underneath = [[] for _ in systems]
    limits = []
    for system, tops in zip(systems, underneath):
        real = [
            n.y for n in voice_notes([item for item in system if item[0] not in strays])
        ]
        limits.append(
            median(tops) if tops else median(real or [0.0]) + NO_STAFF_BELOW * width
        )

    # Stray notes stay in the lists so that the indexes line up, but never get a syllable.
    placed = place_lyrics([voice_notes(s, skip) for s in systems], limits, boxes, width)
    added = 0
    for system, placements in zip(systems, placed):
        by_verse: dict[int, list[Placement]] = {}
        for placement in placements:
            by_verse.setdefault(placement.verse, []).append(placement)
        for verse, verse_placements in by_verse.items():
            kinds = _syllabic(verse_placements)
            for placement in verse_placements:
                global_index = system[placement.note_index][0]
                lyric = ET.SubElement(
                    xml_notes[global_index], "lyric", number=str(verse)
                )
                ET.SubElement(lyric, "syllabic").text = kinds[placement.note_index]
                ET.SubElement(lyric, "text").text = placement.syllable.text
                added += 1
    if not added:  # without words this is no song, and "strays" are likely real notes
        return 0
    _remove_notes(parts[0], [xml_notes[target[i]] for i in sorted(strays)])
    return added


@lru_cache(maxsize=1)
def _engine() -> Any:
    """The OCR engine takes about 15 seconds to load, so it is built once per process."""
    from rapidocr import RapidOCR

    return RapidOCR(params={"Global.log_level": "warning"})


def read_text(image: Path) -> tuple[list[TextBox], float]:
    """OCR one page image. Returns the text boxes and the page width in pixels."""
    from PIL import Image  # imported late: large, and not needed to test the rest

    with Image.open(image) as picture:
        width = float(picture.width)
    found = _engine()(str(image))
    boxes = [
        TextBox(
            text,
            min(p[0] for p in box),
            max(p[0] for p in box),
            min(p[1] for p in box),
            max(p[1] for p in box),
            float(score),
        )
        for box, text, score in zip(found.boxes, found.txts, found.scores)
        if any(c.isalpha() for c in text)
    ]
    return boxes, width
