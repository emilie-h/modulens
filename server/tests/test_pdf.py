import xml.etree.ElementTree as ET

import pytest

from app.pdf import PdfError, check_upload, merge_pages, pdf_to_musicxml


def score(bars: int, parts: int = 1, first_bar: int = 1) -> bytes:
    body = "".join(
        f'<part id="P{p}">'
        + "".join(
            f'<measure number="{first_bar + b}"><note><rest/></note></measure>'
            for b in range(bars)
        )
        + "</part>"
        for p in range(1, parts + 1)
    )
    return f'<score-partwise version="4.0"><part-list/>{body}</score-partwise>'.encode()


def numbers(xml: bytes, part: int = 0) -> list[str]:
    root = ET.fromstring(xml)
    return [m.get("number") for m in root.findall("part")[part].findall("measure")]


def test_accepts_a_pdf_header():
    check_upload(b"%PDF-1.7\n...")


@pytest.mark.parametrize(
    "data, message",
    [
        (b"", "empty"),
        (b"PK\x03\x04 zip file", "not a PDF"),
        (b"<html>" + b"x" * 2000 + b"%PDF-</html>", "not a PDF"),
    ],
)
def test_rejects_other_files(data, message):
    with pytest.raises(PdfError, match=message):
        check_upload(data)


def test_rejects_large_files():
    with pytest.raises(PdfError, match="larger"):
        check_upload(b"%PDF-" + b"x" * 100, max_bytes=50)


def test_joins_pages_and_numbers_bars_again():
    merged = merge_pages([score(2), score(3), score(1)])
    assert numbers(merged) == ["1", "2", "3", "4", "5", "6"]


def test_joins_each_staff_separately():
    merged = merge_pages([score(2, parts=2), score(2, parts=2)])
    assert numbers(merged, 0) == ["1", "2", "3", "4"]
    assert numbers(merged, 1) == ["1", "2", "3", "4"]


def test_refuses_pages_with_a_different_number_of_staves():
    with pytest.raises(PdfError, match="Page 2 has 2 staves"):
        merge_pages([score(1, parts=1), score(1, parts=2)])


def test_refuses_a_first_page_without_music():
    with pytest.raises(PdfError, match="no music"):
        merge_pages([b"<score-partwise><part-list/></score-partwise>"])


def test_pipeline_reads_every_page_in_order_and_cleans_up(tmp_path):
    seen = []

    def render(data, directory):
        paths = []
        for n in (1, 2):
            path = directory / f"page{n}.png"
            path.write_bytes(b"png")
            paths.append(path)
        seen.append(directory)
        return paths

    def recognise(image):
        result = image.with_suffix(".musicxml")
        result.write_bytes(score(2 if image.stem == "page1" else 3))
        return result

    merged = pdf_to_musicxml(b"%PDF-1.7 test", render, recognise)
    assert numbers(merged) == ["1", "2", "3", "4", "5"]
    assert not seen[0].exists()


def test_pipeline_rejects_a_bad_upload_before_rendering():
    def render(data, directory):
        raise AssertionError("must not render")

    with pytest.raises(PdfError):
        pdf_to_musicxml(b"not a pdf", render, lambda image: image)
