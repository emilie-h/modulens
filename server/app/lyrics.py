"""Put OCR lyric text under the notes homr recognised.

homr reads notes but not lyrics. It does record roughly where each symbol sits on
the page, so we read the text under the voice staff separately and match each
syllable to a note by horizontal position, keeping reading order.

Pure functions only: no image or model dependencies, so they are easy to test.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from statistics import median

# Distances are fractions of the page width, so any scan resolution works.
BAND_GAP_BELOW_VOICE = 0.016
BAND_GAP_ABOVE_NEXT = 0.012
LINE_TOLERANCE = 0.008
SKIP_SYLLABLE_COST = 0.08
MIN_CONFIDENCE = 0.5


@dataclass
class TextBox:
    text: str
    left: float
    right: float
    top: float
    bottom: float
    confidence: float = 1.0


@dataclass
class Syllable:
    text: str
    x: float
    #: True when a hyphen links this syllable to the next one.
    hyphen_after: bool = False


@dataclass
class VoiceNote:
    x: float
    y: float
    #: The second note of a tie keeps the earlier syllable and takes none.
    tie_continuation: bool = False


@dataclass
class Placement:
    note_index: int
    verse: int
    syllable: Syllable


def split_box(box: TextBox) -> list[Syllable]:
    """Split one OCR box into syllables, estimating where each one sits."""
    text = box.text
    if not text:
        return []
    per_char = (box.right - box.left) / len(text)
    syllables: list[Syllable] = []
    for match in re.finditer(r"[^\s_\-–—]+|[\-–—]", text):
        token = match.group()
        if token in "-–—":
            if syllables:
                syllables[-1].hyphen_after = True
            continue
        start, end = match.span()
        # Verse numbers such as "1." or "2.I" are labels, not lyrics.
        label = re.match(r"^\d+\.", token)
        if label:
            start += label.end()
            token = token[label.end() :]
        token = token.rstrip(".") if token.endswith("..") else token
        if not any(c.isalpha() for c in token):
            continue
        syllables.append(Syllable(token, box.left + per_char * (start + end) / 2))
    return syllables


def lyric_lines(
    boxes: list[TextBox], top: float, bottom: float, width: float
) -> list[list[Syllable]]:
    """Group the text between `top` and `bottom` into verses, top line first."""
    inside = sorted(
        (
            b
            for b in boxes
            if top <= (b.top + b.bottom) / 2 <= bottom
            and b.confidence >= MIN_CONFIDENCE
            and any(c.isalpha() for c in b.text)
        ),
        key=lambda b: (b.top + b.bottom) / 2,
    )
    rows: list[list[TextBox]] = []
    for box in inside:
        centre = (box.top + box.bottom) / 2
        if rows:
            previous = median((b.top + b.bottom) / 2 for b in rows[-1])
            if centre - previous <= LINE_TOLERANCE * width:
                rows[-1].append(box)
                continue
        rows.append([box])
    lines = []
    for row in rows:
        syllables = [
            s for box in sorted(row, key=lambda b: b.left) for s in split_box(box)
        ]
        if syllables:
            lines.append(syllables)
    return lines


def align(
    syllables: list[Syllable], notes: list[VoiceNote], width: float
) -> list[tuple[int, Syllable]]:
    """
    Match syllables to notes, left to right, minimising total horizontal distance.
    Notes may go without a syllable. A syllable with no plausible note is dropped.
    """
    eligible = [i for i, n in enumerate(notes) if not n.tie_continuation]
    rows, columns = len(syllables), len(eligible)
    skip = SKIP_SYLLABLE_COST * width
    cost = [[0.0] * (columns + 1) for _ in range(rows + 1)]
    for i in range(1, rows + 1):
        cost[i][0] = i * skip
    choice = [[""] * (columns + 1) for _ in range(rows + 1)]
    for i in range(1, rows + 1):
        choice[i][0] = "drop"
        for j in range(1, columns + 1):
            options = (
                (
                    cost[i - 1][j - 1]
                    + abs(syllables[i - 1].x - notes[eligible[j - 1]].x),
                    "match",
                ),
                (cost[i][j - 1], "pass"),
                (cost[i - 1][j] + skip, "drop"),
            )
            cost[i][j], choice[i][j] = min(options, key=lambda option: option[0])

    result = []
    i, j = rows, columns
    while i > 0:
        step = choice[i][j]
        if step == "match":
            result.append((eligible[j - 1], syllables[i - 1]))
            i, j = i - 1, j - 1
        elif step == "pass":
            j -= 1
        else:
            i -= 1
    return result[::-1]


def place_lyrics(
    systems: list[list[VoiceNote]],
    next_staff_tops: list[float],
    boxes: list[TextBox],
    width: float,
) -> list[list[Placement]]:
    """
    For each system, find the lyric lines between the voice notes and the staff
    below, and match them to notes. `next_staff_tops` holds, per system, the
    typical height of the notes on the staff underneath the voice.
    """
    result = []
    for notes, below in zip(systems, next_staff_tops):
        if not notes:
            result.append([])
            continue
        voice_y = median(n.y for n in notes)
        lines = lyric_lines(
            boxes,
            voice_y + BAND_GAP_BELOW_VOICE * width,
            below - BAND_GAP_ABOVE_NEXT * width,
            width,
        )
        result.append(
            [
                Placement(index, verse, syllable)
                for verse, line in enumerate(lines, 1)
                for index, syllable in align(line, notes, width)
            ]
        )
    return result
