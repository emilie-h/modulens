"""Per-page bar counts and wrong-length bars, against hand-counted printed totals."""
import sys
import xml.etree.ElementTree as ET
from fractions import Fraction

PRINTED = [10, 12, 12, 14, 16, 14]
for page, printed in enumerate(PRINTED, 1):
    root = ET.parse(f"{sys.argv[1]}/page{page}.musicxml").getroot()
    for part in root.findall("part"):
        divisions, bad = 1, []
        measures = part.findall("measure")
        for number, measure in enumerate(measures, 1):
            position = longest = 0
            for element in measure:
                if element.tag == "attributes" and element.find("divisions") is not None:
                    divisions = int(element.findtext("divisions"))
                duration = int(element.findtext("duration") or 0)
                if element.tag == "backup":
                    position -= duration
                elif element.tag == "forward" or (element.tag == "note" and element.find("chord") is None):
                    position += duration
                longest = max(longest, position)
            if Fraction(longest, divisions) != 4:
                bad.append((number, str(Fraction(longest, divisions))))
        print(f"page {page} {part.get('id')}: {len(measures)}/{printed} bars, wrong length: {bad}")
