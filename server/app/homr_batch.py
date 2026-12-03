"""Run homr on a folder of page images in one process and save where each symbol sits.

    python -m app.homr_batch <folder>

Loading homr's models is slow, so every page is read by this one process instead of
starting homr again for each page. For each <folder>/pageN.png it writes
pageN.musicxml (homr does that itself) and pageN.symbols.json, and prints one line,
"done pageN.png", when the page is finished so the caller can show progress.

It hooks into homr's own code, so it is tied to the homr version in use.
"""

import json
import sys
from pathlib import Path

import homr.main as homr_main

current: dict[str, str] = {}
captured: list[list[dict]] = []
original_generate = homr_main.generate_xml
original_process = homr_main.process_image


def capture(args, staffs, title):
    for staff in staffs:
        captured.append(
            [
                {
                    "rhythm": s.rhythm,
                    "pitch": s.pitch,
                    "slur": s.slur,
                    "position": s.position,
                    "xy": None
                    if s.image_coordinates is None
                    else [float(v) for v in s.image_coordinates],
                }
                for s in staff
            ]
        )
    return original_generate(args, staffs, title)


def process(image_file, config, xml_generator_args):
    captured.clear()
    result = original_process(image_file, config, xml_generator_args)
    image = Path(image_file)
    image.with_suffix(".symbols.json").write_text(
        json.dumps(captured), encoding="utf-8"
    )
    print(f"done {image.name}", flush=True)
    return result


if __name__ == "__main__":
    homr_main.generate_xml = capture
    homr_main.process_image = process
    sys.argv = [sys.argv[0], sys.argv[1], "--no-title"]
    homr_main.main()
