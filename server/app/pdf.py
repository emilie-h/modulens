"""Turn an uploaded PDF score into one MusicXML document.

Steps: check the upload, render each page to an image, run the music recogniser on
every page, and join the pages into one score.

The heavy parts (pypdfium2 and homr) are passed in as functions, so the checks and
the joining can be tested without either installed. The defaults load them on use.

Not connected to the app yet. Nothing here stores an upload: pages live in a
temporary directory that is removed when the work is done.
"""

from __future__ import annotations

import subprocess
import sys
import tempfile
import threading
import xml.etree.ElementTree as ET
from collections.abc import Callable
from pathlib import Path

from app.pagelyrics import group_voices

MAX_BYTES = 20 * 1024 * 1024
MAX_PAGES = 12
#: homr shrinks every page to this width before reading it, so rendering larger only wastes time and memory.
RENDER_WIDTH = 1920
PAGE_TIMEOUT_SECONDS = 300


class PdfError(ValueError):
    """The upload is not usable. The message is safe to show to the user."""


def check_upload(data: bytes, max_bytes: int = MAX_BYTES) -> None:
    """Cheap checks before any parser sees the bytes."""
    if not data:
        raise PdfError("The file is empty.")
    if len(data) > max_bytes:
        raise PdfError(f"The file is larger than {max_bytes // (1024 * 1024)} MB.")
    # A PDF starts with %PDF-, though some writers put a few bytes in front.
    if b"%PDF-" not in data[:1024]:
        raise PdfError("The file is not a PDF.")


def render_pages(
    data: bytes, directory: Path, max_pages: int = MAX_PAGES, width: int = RENDER_WIDTH
) -> list[Path]:
    """Render every page to a PNG in `directory`, in page order."""
    import pypdfium2 as pdfium  # imported late: large, and not needed to test the rest

    try:
        document = pdfium.PdfDocument(data)
    except Exception as error:  # pypdfium2 raises its own error types for bad files
        raise PdfError("The PDF could not be opened.") from error
    try:
        if len(document) == 0:
            raise PdfError("The PDF has no pages.")
        if len(document) > max_pages:
            raise PdfError(f"The PDF has more than {max_pages} pages.")
        paths = []
        for number, page in enumerate(document, 1):
            path = directory / f"page{number}.png"
            page.render(scale=width / page.get_width()).to_pil().save(path)
            paths.append(path)
        return paths
    finally:
        document.close()


def recognise_with_homr(
    images: list[Path],
    on_progress: Callable[[int, int], None] = lambda done, total: None,
    timeout_per_page: int = PAGE_TIMEOUT_SECONDS,
) -> list[Path]:
    """
    Run homr on all page images in one process (loading its models takes a while, so it
    is done once) and return the MusicXML file written next to each image.
    """
    folder = images[0].parent
    process = subprocess.Popen(
        [sys.executable, "-m", "app.homr_batch", str(folder)],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        cwd=Path(__file__).resolve().parents[1],
    )
    timer = threading.Timer(timeout_per_page * len(images), process.kill)
    timer.start()
    try:
        done = 0
        for line in process.stdout:
            if line.startswith("done "):
                done += 1
                on_progress(done, len(images))
        process.wait()
    finally:
        timer.cancel()
        if process.poll() is None:
            process.kill()
    if process.returncode != 0:
        raise PdfError("The score could not be read, or it took too long.")
    results = [image.with_suffix(".musicxml") for image in images]
    for image, result in zip(images, results):
        if not result.exists():
            raise PdfError(f"No music was found on {image.stem}.")
    return results


def add_page_lyrics(image: Path, page_xml: bytes) -> bytes:
    """Add the words of a page to its MusicXML: the lyrics, and on page 1 the title."""
    import json

    from app.pagelyrics import add_lyrics, find_title, read_text, set_title

    symbols_file = image.with_suffix(".symbols.json")
    if not symbols_file.exists():
        return page_xml
    boxes, width = read_text(image)
    root = ET.fromstring(page_xml)
    symbols = json.loads(symbols_file.read_text(encoding="utf-8"))
    changed = add_lyrics(root, symbols, boxes, width) > 0
    title = find_title(symbols, boxes, width) if image.stem == "page1" else ""
    if title:
        set_title(root, title)
    if not (changed or title):
        return page_xml
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def _has_music(measure: ET.Element) -> bool:
    return any(child.tag in ("note", "backup", "forward") for child in measure)


def tidy_part(part: ET.Element) -> None:
    """
    Clean up what page-by-page recognition leaves behind.

    - A page that starts with a repeat sign comes out with a bar holding only the clef,
      key and time. Its settings move into the next bar and the empty bar is dropped.
    - A bar with nothing in it at all is dropped.
    - A slur needs a start and a stop. Unpaired ones are removed.
    - Notes are written voice by voice, so that they are drawn on the right beat.
    """
    measures = part.findall("measure")
    for index, measure in enumerate(measures):
        if _has_music(measure):
            continue
        following = measures[index + 1] if index + 1 < len(measures) else None
        settings = [child for child in measure if child.tag == "attributes"]
        if following is not None:
            for position, attributes in enumerate(settings):
                following.insert(position, attributes)
        part.remove(measure)

    open_slurs: dict[str, tuple[ET.Element, ET.Element]] = {}
    unpaired: list[tuple[ET.Element, ET.Element]] = []
    for notations in part.iter("notations"):
        for slur in list(notations.findall("slur")):
            key = slur.get("number", "1")
            if slur.get("type") == "start":
                if key in open_slurs:
                    unpaired.append(open_slurs[key])
                open_slurs[key] = (notations, slur)
            elif slur.get("type") == "stop":
                if key in open_slurs:
                    del open_slurs[key]
                else:
                    unpaired.append((notations, slur))
    unpaired.extend(open_slurs.values())
    for notations, slur in unpaired:
        notations.remove(slur)


def bar_warnings(xml: bytes) -> list[str]:
    """List the bars whose length does not fill the time signature, which are likely misread."""
    from fractions import Fraction

    root = ET.fromstring(xml)
    warnings: list[str] = []
    for part in root.findall("part"):
        divisions, beats, beat_type = 1, 4, 4
        wrong: list[int] = []
        for number, measure in enumerate(part.findall("measure"), 1):
            divisions = int(measure.findtext("attributes/divisions") or divisions)
            beats = int(measure.findtext("attributes/time/beats") or beats)
            beat_type = int(measure.findtext("attributes/time/beat-type") or beat_type)
            position = longest = 0
            for element in measure:
                duration = int(element.findtext("duration") or 0)
                if element.tag == "backup":
                    position -= duration
                elif element.tag == "forward" or (
                    element.tag == "note" and element.find("chord") is None
                ):
                    position += duration
                longest = max(longest, position)
            if Fraction(longest, divisions) != Fraction(beats * 4, beat_type):
                wrong.append(number)
        if wrong:
            name = part.get("id", "")
            bars = ", ".join(str(n) for n in wrong)
            warnings.append(
                f"Staff {name}: bars {bars} may have been misread (wrong length)."
            )
    return warnings


def merge_pages(pages: list[bytes]) -> bytes:
    """
    Join the MusicXML of several pages into one score.

    Each page is a score-partwise document. Part N of every page is appended to part N
    of the first page, and the bars are numbered again. The pages come from our own
    recogniser, not from the user.
    """
    if not pages:
        raise PdfError("No pages to join.")
    roots = [ET.fromstring(page) for page in pages]
    base = roots[0]
    base_parts = base.findall("part")
    if not base_parts:
        raise PdfError("The first page has no music.")
    for number, root in enumerate(roots[1:], 2):
        parts = root.findall("part")
        if len(parts) != len(base_parts):
            raise PdfError(
                f"Page {number} has {len(parts)} staves, but page 1 has {len(base_parts)}."
            )
        for target, source in zip(base_parts, parts):
            target.extend(source.findall("measure"))
    for part in base_parts:
        tidy_part(part)
        for number, measure in enumerate(part.findall("measure"), 1):
            group_voices(measure)
            measure.set("number", str(number))
    return ET.tostring(base, encoding="utf-8", xml_declaration=True)


def pdf_to_musicxml(
    data: bytes,
    render: Callable[[bytes, Path], list[Path]] = render_pages,
    recognise: Callable[..., list[Path]] = recognise_with_homr,
    annotate: Callable[[Path, bytes], bytes] = add_page_lyrics,
    on_progress: Callable[[int, int], None] = lambda done, total: None,
) -> bytes:
    """
    Check the PDF, read every page and return one MusicXML document.

    `on_progress(done, total)` is called once the pages are counted, with done = 0, and
    again after each page is recognised.
    """
    check_upload(data)
    with tempfile.TemporaryDirectory(prefix="modulens-pdf-") as name:
        images = render(data, Path(name))
        on_progress(0, len(images))
        results = recognise(images, on_progress)
        pages = [
            annotate(image, result.read_bytes())
            for image, result in zip(images, results)
        ]
        return merge_pages(pages)
