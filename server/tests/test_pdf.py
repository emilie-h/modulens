import xml.etree.ElementTree as ET

import pytest

from app.pdf import PdfError, bar_warnings, check_upload, merge_pages, pdf_to_musicxml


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


def test_pipeline_reads_every_page_in_order_reports_progress_and_cleans_up():
    seen, progress = [], []

    def render(data, directory):
        paths = []
        for n in (1, 2):
            path = directory / f"page{n}.png"
            path.write_bytes(b"png")
            paths.append(path)
        seen.append(directory)
        return paths

    def recognise(images, on_progress):
        results = []
        for done, image in enumerate(images, 1):
            result = image.with_suffix(".musicxml")
            result.write_bytes(score(2 if image.stem == "page1" else 3))
            results.append(result)
            on_progress(done, len(images))
        return results

    merged = pdf_to_musicxml(
        b"%PDF-1.7 test",
        render,
        recognise,
        lambda image, xml: xml,
        lambda done, total: progress.append((done, total)),
    )
    assert numbers(merged) == ["1", "2", "3", "4", "5"]
    assert progress == [(0, 2), (1, 2), (2, 2)]
    assert not seen[0].exists()


def test_pipeline_rejects_a_bad_upload_before_rendering():
    def render(data, directory):
        raise AssertionError("must not render")

    with pytest.raises(PdfError):
        pdf_to_musicxml(b"not a pdf", render, lambda images, progress: images)


def page_with_leading_settings_bar() -> bytes:
    return (
        b'<score-partwise version="4.0"><part-list/><part id="P1">'
        b'<measure number="1"><attributes><divisions>2</divisions></attributes>'
        b"<attributes><clef><sign>G</sign></clef></attributes></measure>"
        b'<measure number="2"><barline><repeat direction="forward"/></barline>'
        b"<note><rest/><duration>8</duration></note></measure>"
        b'<measure number="3"/></part></score-partwise>'
    )


def test_moves_the_settings_of_an_empty_leading_bar_and_drops_empty_bars():
    merged = merge_pages([score(1), page_with_leading_settings_bar()])
    root = ET.fromstring(merged)
    bars = root.find("part").findall("measure")
    assert [m.get("number") for m in bars] == ["1", "2"]
    assert [child.tag for child in bars[1]][:3] == [
        "attributes",
        "attributes",
        "barline",
    ]


def slurred(*kinds: str) -> bytes:
    notes = "".join(
        f'<note><rest/><notations><slur type="{kind}" number="1"/></notations></note>'
        for kind in kinds
    )
    return (
        f'<score-partwise><part-list/><part id="P1"><measure number="1">{notes}</measure>'
        "</part></score-partwise>"
    ).encode()


def slur_types(xml: bytes) -> list[str]:
    return [s.get("type") for s in ET.fromstring(xml).iter("slur")]


def test_keeps_paired_slurs_and_removes_unpaired_ones():
    assert slur_types(merge_pages([slurred("start", "stop")])) == ["start", "stop"]
    assert slur_types(merge_pages([slurred("stop", "start", "stop", "start")])) == [
        "start",
        "stop",
    ]


def bars(*durations: int) -> bytes:
    body = "".join(
        f'<measure number="{n}"'
        + (
            "><attributes><divisions>2</divisions><time><beats>4</beats>"
            "<beat-type>4</beat-type></time></attributes>"
            if n == 1
            else ">"
        )
        + f"<note><rest/><duration>{d}</duration></note></measure>"
        for n, d in enumerate(durations, 1)
    )
    return f'<score-partwise><part-list/><part id="P1">{body}</part></score-partwise>'.encode()


def test_flags_bars_that_do_not_fill_the_time_signature():
    assert bar_warnings(bars(8, 8, 8)) == []
    assert bar_warnings(bars(8, 10, 6, 8)) == [
        "Staff P1: bars 2, 3 may have been misread (wrong length)."
    ]


def test_writes_each_voice_in_one_run_without_moving_any_note():
    def note(step, voice):
        return f"<note><pitch><step>{step}</step></pitch><duration>1</duration><voice>{voice}</voice></note>"

    back = "<backup><duration>1</duration></backup>"
    # two voices written in turns, with a dynamic in front of the second note of voice 1
    bar = note("C", 1) + back + note("E", 5) + "<direction/>" + note("D", 1)
    xml = f'<score-partwise><part-list/><part id="P1"><measure>{bar}</measure></part></score-partwise>'
    measure = ET.fromstring(merge_pages([xml.encode()])).find("part/measure")
    assert [c.findtext("pitch/step") or c.tag for c in measure] == [
        "C",
        "direction",
        "D",
        "backup",
        "E",
    ]
    assert measure.findtext("backup/duration") == "2"
    # E started with C, and still does
    assert measure.find("forward") is None
