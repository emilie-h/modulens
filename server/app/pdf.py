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
import xml.etree.ElementTree as ET
from collections.abc import Callable
from pathlib import Path

MAX_BYTES = 20 * 1024 * 1024
MAX_PAGES = 12
RENDER_DPI = 300
PAGE_TIMEOUT_SECONDS = 120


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
    data: bytes, directory: Path, max_pages: int = MAX_PAGES, dpi: int = RENDER_DPI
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
            page.render(scale=dpi / 72).to_pil().save(path)
            paths.append(path)
        return paths
    finally:
        document.close()


def recognise_with_homr(image: Path, timeout: int = PAGE_TIMEOUT_SECONDS) -> Path:
    """Run homr on one page image and return the MusicXML file it wrote next to it."""
    homr = Path(sys.executable).with_name(
        "homr.exe" if sys.platform == "win32" else "homr"
    )
    try:
        subprocess.run(
            [str(homr), str(image)], check=True, timeout=timeout, capture_output=True
        )
    except subprocess.TimeoutExpired as error:
        raise PdfError(f"Reading {image.stem} took too long.") from error
    except subprocess.CalledProcessError as error:
        raise PdfError(f"Reading {image.stem} failed.") from error
    result = image.with_suffix(".musicxml")
    if not result.exists():
        raise PdfError(f"No music was found on {image.stem}.")
    return result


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
        for number, measure in enumerate(part.findall("measure"), 1):
            measure.set("number", str(number))
    return ET.tostring(base, encoding="utf-8", xml_declaration=True)


def pdf_to_musicxml(
    data: bytes,
    render: Callable[[bytes, Path], list[Path]] = render_pages,
    recognise: Callable[[Path], Path] = recognise_with_homr,
) -> bytes:
    """Check the PDF, read every page and return one MusicXML document."""
    check_upload(data)
    with tempfile.TemporaryDirectory(prefix="modulens-pdf-") as name:
        directory = Path(name)
        images = render(data, directory)
        return merge_pages([recognise(image).read_bytes() for image in images])
