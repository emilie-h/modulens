"""Structural quality report for a recognised MusicXML file (trusted, local input)."""
import sys
import xml.etree.ElementTree as ET
from collections import Counter
from fractions import Fraction

root = ET.parse(sys.argv[1]).getroot()
print("parts:", [p.findtext("part-name") for p in root.iter("score-part")])
for tag in ("note", "lyric", "harmony", "repeat", "ending", "tie", "slur", "tuplet", "dynamics", "time", "key"):
    print(f"{tag}: {sum(1 for _ in root.iter(tag))}")
print("time signatures:", Counter(f"{t.findtext('beats')}/{t.findtext('beat-type')}" for t in root.iter("time")))
print("key fifths:", Counter(k.findtext("fifths") for k in root.iter("key")))

for part in root.findall("part"):
    divisions, bad, measures = 1, [], part.findall("measure")
    for number, measure in enumerate(measures, 1):
        divisions = int(measure.findtext("attributes/divisions") or divisions)
        position, longest = 0, 0
        for element in measure:
            duration = int(element.findtext("duration") or 0)
            if element.tag == "backup":
                position -= duration
            elif element.tag == "forward" or (element.tag == "note" and element.find("chord") is None):
                position += duration
            longest = max(longest, position)
        beats = Fraction(longest, divisions)
        if beats != 4:
            bad.append((number, str(beats)))
    print(f"part {part.get('id')}: {len(measures)} measures, {len(bad)} not 4 quarter notes long")
    print("  first wrong (measure, quarters):", bad[:20])

# Bars 1-4 of every part, for comparison against the printed page.
for part in root.findall("part"):
    print(f"--- {part.get('id')} bars 1-4")
    for number, measure in enumerate(part.findall("measure")[:4], 1):
        notes = []
        for n in measure.findall("note"):
            if n.find("rest") is not None:
                name = "rest"
            else:
                alter = {"1": "#", "-1": "b"}.get(n.findtext("pitch/alter"), "")
                name = f"{n.findtext('pitch/step')}{alter}{n.findtext('pitch/octave')}"
            dots = "." * len(n.findall("dot"))
            prefix = "+" if n.find("chord") is not None else ""
            notes.append(f"{prefix}{name}:{n.findtext('type')}{dots}(s{n.findtext('staff') or 1})")
        print(number, " ".join(notes))
