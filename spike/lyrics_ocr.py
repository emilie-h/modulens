"""Feasibility test: can plain OCR read the lyric lines of a rendered page?

Usage: python lyrics_ocr.py <page.png>
Prints each detected text box with its position and confidence, top to bottom.
"""
import sys
import time

from rapidocr import RapidOCR

sys.stdout.reconfigure(encoding="utf-8")
engine = RapidOCR()
start = time.time()
result = engine(sys.argv[1])
elapsed = time.time() - start

rows = sorted(
    zip(result.boxes, result.txts, result.scores),
    key=lambda row: (round(row[0][0][1] / 25), row[0][0][0]),
)
for box, text, score in rows:
    print(f"y={box[0][1]:6.0f} x={box[0][0]:6.0f} {score:.2f}  {text}")
print(f"{len(rows)} boxes in {elapsed:.1f}s")
