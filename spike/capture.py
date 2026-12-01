"""Run homr on a page and save every recognised symbol with its position on the image.

Usage: python capture.py <page.png> <out.json>
"""
import json
import sys

import homr.main as homr_main

captured = []
original_generate = homr_main.generate_xml


def capture(args, staffs, title):
    for staff in staffs:
        captured.append([
            {
                "rhythm": s.rhythm,
                "pitch": s.pitch,
                "slur": s.slur,
                "position": s.position,
                "xy": None if s.image_coordinates is None else [float(v) for v in s.image_coordinates],
            }
            for s in staff
        ])
    return original_generate(args, staffs, title)


homr_main.generate_xml = capture
out = sys.argv.pop(2)
sys.argv.append("--no-title")
homr_main.main()
with open(out, "w", encoding="utf-8") as f:
    json.dump(captured, f)
