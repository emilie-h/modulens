"""Convert a PDF score to MusicXML on this machine, to check that recognition works.

Usage (from server/):
    .venv\\Scripts\\python scripts\\pdf_to_musicxml.py <score.pdf> [out.musicxml]

Slow: about 20 seconds and 1.7 GB of memory per page.
"""

import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.pdf import (
    PdfError,
    add_page_lyrics,
    bar_warnings,
    pdf_to_musicxml,
    recognise_with_homr,
    render_pages,
)

phases: dict[str, float] = {}


def timed(name, function):
    """Wrap a pipeline step so that the time spent in it is added up and reported."""

    def run(*args, **kwargs):
        begin = time.time()
        try:
            return function(*args, **kwargs)
        finally:
            phases[name] = phases.get(name, 0.0) + time.time() - begin

    return run


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    source = Path(sys.argv[1])
    target = Path(sys.argv[2]) if len(sys.argv) > 2 else source.with_suffix(".musicxml")
    start = time.time()
    try:
        result = pdf_to_musicxml(
            source.read_bytes(),
            render=timed("render pages", render_pages),
            recognise=timed("homr (all pages)", recognise_with_homr),
            annotate=timed("lyrics (OCR)", add_page_lyrics),
            on_progress=lambda done, total: print(
                f"page {done}/{total} read after {time.time() - start:.0f} s",
                flush=True,
            ),
        )
    except PdfError as error:
        print(f"Failed: {error}")
        return 1
    target.write_bytes(result)

    root = ET.fromstring(result)
    for part in root.findall("part"):
        measures = part.findall("measure")
        notes = sum(len(m.findall("note")) for m in measures)
        print(f"{part.get('id')}: {len(measures)} bars, {notes} notes")
    for warning in bar_warnings(result):
        print(warning)
    for name, seconds in phases.items():
        print(f"  {name:<18}{seconds:6.0f} s")
    print(f"Wrote {target} in {time.time() - start:.0f} s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
