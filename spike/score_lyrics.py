"""Score lyric placement against a hand-made answer key.

Usage: python score_lyrics.py <answers.json> <page.png> <symbols.json> ...

The answer key is read from the printed page and kept out of git, because it
contains the song's lyrics.
"""
import json
import re
import sys
from pathlib import Path
from statistics import median

from PIL import Image
from rapidocr import RapidOCR

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from app.lyrics import TextBox, VoiceNote, place_lyrics  # noqa: E402

sys.stdout.reconfigure(encoding="utf-8")
answers = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
ocr = RapidOCR()


def systems_of(symbols):
    """Split a voice into systems; each note is (bar, index_in_bar, symbol)."""
    systems, current, bar, index = [], [], 1, 0
    for s in symbols:
        kind = s["rhythm"]
        if kind == "newline":
            systems.append(current)
            current = []
        elif re.match(r"(barline|repeat|doublebar|bolddoublebar)", kind):
            if index or any(n[0] == bar for n in current) or current:
                bar, index = bar + 1, 0
        elif kind.startswith("note") and s["xy"]:
            current.append((bar, index, s))
            index += 1
    if current:
        systems.append(current)
    return systems


def voice_notes(system):
    notes, previous = [], None
    for _, _, s in system:
        tied = (
            previous is not None
            and "slurStop" in s["slur"]
            and "slurStart" in previous["slur"]
            and s["pitch"] == previous["pitch"]
        )
        notes.append(VoiceNote(s["xy"][0], s["xy"][1], tied))
        previous = s
    return notes


def letters(text):
    return re.sub(r"[^a-z]", "", text.lower())


total_right = total = total_extra = 0
for page_png, symbols_json in zip(sys.argv[2::2], sys.argv[3::2]):
    page = Path(page_png).stem
    width = Image.open(page_png).width
    voices = json.loads(Path(symbols_json).read_text(encoding="utf-8"))
    voice, accompaniment = systems_of(voices[0]), systems_of(voices[1])
    below = [
        median(s["xy"][1] for _, _, s in system if s["position"].startswith("upper"))
        for system in accompaniment
    ]
    found = ocr(page_png)
    boxes = [
        TextBox(t, min(p[0] for p in b), max(p[0] for p in b), min(p[1] for p in b), max(p[1] for p in b), c)
        for b, t, c in zip(found.boxes, found.txts, found.scores)
    ]
    placed = place_lyrics([voice_notes(s) for s in voice], below, boxes, width)

    got = {}
    for system, placements in zip(voice, placed):
        for p in placements:
            bar, index, _ = system[p.note_index]
            got[(p.verse, bar, index)] = letters(p.syllable.text)

    expected = {
        (int(verse), int(bar), int(index)): letters(word)
        for verse, bars in answers[page].items()
        for bar, words in bars.items()
        for index, word in words
    }
    right = sum(got.get(k) == v for k, v in expected.items())
    extra = len(set(got) - set(expected))
    print(f"{page}: {right}/{len(expected)} syllables on the correct note, {extra} extra")
    for k, v in sorted(expected.items()):
        if got.get(k) != v:
            print(f"   verse {k[0]} bar {k[1]} note {k[2]}: expected '{v}', got '{got.get(k)}'")
    total_right, total, total_extra = total_right + right, total + len(expected), total_extra + extra
print(f"TOTAL: {total_right}/{total} = {100 * total_right / total:.1f}% correct, {total_extra} extra")
