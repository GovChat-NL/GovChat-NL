"""The final check after an export, tried on the known ways in which a
"redacted" PDF still gives its secrets away. Every pitfall here is a file that
looks redacted and is not; the check has to refuse each of them.

All names and numbers are invented.
"""
import io
import json
import sys
import zlib
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, ByteStringObject, DictionaryObject, NameObject, NumberObject, StreamObject, TextStringObject
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services" / "anonimiseren"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import app as service  # noqa: E402
import audit  # noqa: E402
import ocr  # noqa: E402
import pdfwork  # noqa: E402

NAME = "Sanne Verbeek"
OPTIONS = dict(mode="hybride", dpi=150, style="zwart", labels=True, max_pages=100)


def pdf(*pages) -> bytes:
    """A PDF with one page per list of (x, y, text) lines; a callable draws the page itself."""
    buffer = io.BytesIO()
    sheet = canvas.Canvas(buffer, pagesize=A4)
    for page in pages:
        if callable(page):
            page(sheet)
        else:
            sheet.setFont("Helvetica", 11)
            for x, y, text in page:
                sheet.drawString(x, y, text)
        sheet.showPage()
    sheet.save()
    return buffer.getvalue()


def places(data: bytes, needle: str, only_page: int | None = None) -> dict[int, list[dict]]:
    found: dict[int, list[dict]] = {}
    with pdfwork.LOCK:
        document = pdfwork.open_document(data, 100)
        for index in range(len(document)):
            if only_page not in (None, index):
                continue
            content = pdfwork.read_page(document[index])
            for start, end in pdfwork.find_text(content, needle):
                found.setdefault(index, []).append({"rects": pdfwork.span_rects(content, start, end), "label": "5.1.2.e", "text": needle})
        document.close()
    return found


def failing(report: dict) -> set[str]:
    return {check["id"] for check in report["checks"] if not check["ok"]}


def check(report: dict, name: str) -> dict:
    return next(item for item in report["checks"] if item["id"] == name)


@pytest.fixture(scope="module")
def source() -> bytes:
    return pdf(
        [(72, 760, "Van: Sanne Verbeek, team Vergunningen"), (72, 740, "Onderwerp: aanvraag uitbouw"), (72, 700, "De aanvraag is volledig en past in het bestemmingsplan.")],
        [(72, 760, "Bijlage: tekening van de uitbouw"), (72, 740, "Schaal 1:100, getekend in maart 2026.")],
    )


@pytest.fixture(scope="module")
def bars(source) -> dict:
    return places(source, NAME)


@pytest.fixture(scope="module")
def good(source, bars) -> bytes:
    return pdfwork.redact(source, bars, **OPTIONS)[0]


def changed(data: bytes, change) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(data)))
    change(writer)
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def test_a_clean_export_passes_every_check(source, bars, good):
    report = audit.run(source, good, bars, max_pages=100)
    assert report["ok"] is True and failing(report) == set() and report["remaining"] == []
    assert check(report, "tekst")["searched"] == 1 and check(report, "pixels")["bars"] == 1
    # Writing the same file again with the tool the pitfalls use changes nothing.
    assert audit.run(source, changed(good, lambda writer: None), bars, max_pages=100)["ok"] is True


# --- Pitfalls: the value hides in a part of the file that no page shows -----

def _properties(writer):
    writer.add_metadata({"/Author": NAME, "/Title": "Aanvraag uitbouw"})


def _xmp(writer):
    stream = StreamObject()
    stream._data = f'<x:xmpmeta xmlns:x="adobe:ns:meta/"><dc:creator>{NAME}</dc:creator></x:xmpmeta>'.encode()
    stream[NameObject("/Type")] = NameObject("/Metadata")
    stream[NameObject("/Subtype")] = NameObject("/XML")
    writer._root_object[NameObject("/Metadata")] = writer._add_object(stream)


def _attachment(writer):
    writer.add_attachment("notitie.txt", f"Gebeld met {NAME} over de uitbouw.".encode())


def _note(writer):
    from pypdf.annotations import FreeText
    writer.add_annotation(page_number=1, annotation=FreeText(text=f"Navragen bij {NAME}", rect=(50, 50, 300, 100)))


def _form_field(writer):
    field = DictionaryObject({
        NameObject("/Type"): NameObject("/Annot"), NameObject("/Subtype"): NameObject("/Widget"), NameObject("/FT"): NameObject("/Tx"),
        NameObject("/T"): TextStringObject("naam"), NameObject("/V"): TextStringObject(NAME),
        NameObject("/Rect"): ArrayObject([NumberObject(50), NumberObject(50), NumberObject(300), NumberObject(70)]),
    })
    reference = writer._add_object(field)
    writer.pages[1][NameObject("/Annots")] = ArrayObject([reference])
    writer._root_object[NameObject("/AcroForm")] = DictionaryObject({NameObject("/Fields"): ArrayObject([reference])})


def _script(writer):
    writer._root_object[NameObject("/OpenAction")] = DictionaryObject({
        NameObject("/Type"): NameObject("/Action"), NameObject("/S"): NameObject("/JavaScript"), NameObject("/JS"): TextStringObject(f"app.alert('{NAME}')"),
    })


def _bookmark(writer):
    writer.add_outline_item(f"Mail van {NAME}", 0)


def _thumbnail(writer):
    thumb = StreamObject()
    thumb._data = bytes(16)
    for key, value in (("/Width", 4), ("/Height", 4), ("/BitsPerComponent", 8)):
        thumb[NameObject(key)] = NumberObject(value)
    thumb[NameObject("/ColorSpace")] = NameObject("/DeviceGray")
    writer.pages[0][NameObject("/Thumb")] = writer._add_object(thumb)


def _layer(writer):
    layer = writer._add_object(DictionaryObject({NameObject("/Type"): NameObject("/OCG"), NameObject("/Name"): TextStringObject("Concept")}))
    writer._root_object[NameObject("/OCProperties")] = DictionaryObject({
        NameObject("/OCGs"): ArrayObject([layer]), NameObject("/D"): DictionaryObject({NameObject("/OFF"): ArrayObject([layer])}),
    })


def _packed_leftover(writer):
    # An object that no page uses any more, packed, as an editor leaves it behind.
    leftover = StreamObject()
    leftover._data = f"BT /F1 11 Tf 72 760 Td ({NAME}) Tj ET".encode()
    writer._add_object(leftover.flate_encode())


def _hex_leftover(writer):
    writer._add_object(DictionaryObject({NameObject("/Oud"): ByteStringObject(b"\xfe\xff" + NAME.encode("utf-16-be"))}))


@pytest.mark.parametrize("change,expected", [
    (_properties, {"structuur", "bytes"}),
    (_xmp, {"structuur", "bytes"}),
    (_attachment, {"structuur", "bytes"}),
    (_note, {"structuur", "bytes"}),
    (_form_field, {"structuur", "bytes"}),
    (_script, {"structuur", "bytes"}),
    (_bookmark, {"structuur", "bytes"}),
    (_thumbnail, {"structuur"}),
    (_layer, {"structuur"}),
    (_packed_leftover, {"bytes"}),
    (_hex_leftover, {"bytes"}),
], ids=["eigenschappen", "xmp", "bijlage", "opmerking", "formulierveld", "script", "bladwijzer", "miniatuur", "laag", "ingepakt-restant", "hex-restant"])
def test_a_value_outside_the_pages_is_caught(source, bars, good, change, expected):
    report = audit.run(source, changed(good, change), bars, max_pages=100)
    assert report["ok"] is False and failing(report) == expected


def test_an_earlier_version_inside_the_file_is_caught(source, bars, good):
    # "Save" in many editors appends the change and keeps the old file in front of it.
    reader = PdfReader(io.BytesIO(good))
    size, old_start = int(reader.trailer["/Size"]), int(good.rsplit(b"startxref", 1)[1].split()[0])
    root, info = reader.trailer.raw_get("/Root"), reader.trailer.raw_get("/Info")
    update = b"%d 0 obj\n(Concept van Sanne Verbeek)\nendobj\n" % size
    table = b"xref\n%d 1\n%010d 00000 n \ntrailer\n<< /Size %d /Root %d 0 R /Info %d 0 R /Prev %d >>\n" % (size, len(good), size + 1, root.idnum, info.idnum, old_start)
    appended = good + update + table + b"startxref\n%d\n%%%%EOF\n" % (len(good) + len(update))
    assert len(PdfReader(io.BytesIO(appended)).pages) == 2, "an ordinary reader opens it without complaint"
    report = audit.run(source, appended, bars, max_pages=100)
    assert "structuur" in failing(report) and "eerdere versie" in check(report, "structuur")["problems"]


# --- Pitfalls: the bar is not a real bar ----------------------------------

def test_a_black_box_drawn_over_the_text_is_caught(source, bars):
    # The classic mistake: a rectangle on top, the text still underneath.
    cover = io.BytesIO()
    sheet = canvas.Canvas(cover, pagesize=A4)
    for x, y, w, h in bars[0][0]["rects"]:
        sheet.rect(x * A4[0], A4[1] - (y + h) * A4[1], w * A4[0], h * A4[1], fill=1, stroke=0)
    sheet.save()
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(source)))
    writer.pages[0].merge_page(PdfReader(cover).pages[0])
    buffer = io.BytesIO()
    writer.write(buffer)
    covered = buffer.getvalue()
    image = pdfwork.render_page(pdfwork.open_document(covered, 100)[0], 800)
    x, y, w, h = bars[0][0]["rects"][0]
    assert image.getpixel((int((x + w / 2) * 800), int((y + h / 2) * image.height))) == (0, 0, 0), "it looks redacted"
    report = audit.run(source, covered, bars, max_pages=100)
    assert {"tekst", "pixels"} <= failing(report)
    assert check(report, "tekst")["underBars"] > 0 and check(report, "pixels")["pages"] == [1]


def test_a_bar_that_was_not_painted_is_caught(source, bars, monkeypatch):
    # The text layer is gone but the picture still shows the name.
    monkeypatch.setattr(pdfwork, "_paint", lambda *args, **kwargs: None)
    unpainted = pdfwork.redact(source, bars, **OPTIONS)[0]
    monkeypatch.undo()
    report = audit.run(source, unpainted, bars, max_pages=100)
    assert "pixels" in failing(report) and check(report, "pixels")["wrong"] == 1


def test_a_bar_in_the_wrong_colour_is_caught(source, bars):
    white = pdfwork.redact(source, bars, **{**OPTIONS, "style": "wit"})[0]
    assert audit.run(source, white, bars, style="wit", max_pages=100)["ok"] is True
    assert "pixels" in failing(audit.run(source, white, bars, style="zwart", max_pages=100))


# --- Pitfalls: the value is still readable somewhere else ----------------------

VARIANTS = [
    (72, 760, "S a n n e   V e r b e e k"),      # spaced out
    (72, 740, "SANNE VERBEEK"),                  # capitals
    (72, 720, "Overleg gehad met mevrouw Sanne Ver-"), (72, 706, "beek over de zienswijze."),  # broken at the end of a line
    (72, 680, "sanne  verbeek"),                 # lower case, two spaces
    (72, 660, "Sanne-Verbeek"),                  # another separator
    (72, 620, "Sanne Verbeekstra woont er naast."),  # another name: not a hit
    (72, 600, "Groet, Sanne"),                   # half the value: not a hit
]


@pytest.fixture(scope="module")
def spread() -> bytes:
    return pdf([(72, 760, "Van: Sanne Verbeek"), (72, 740, "Onderwerp: aanvraag uitbouw")], VARIANTS)


def test_other_spellings_of_a_redacted_value_are_found(spread):
    first = places(spread, NAME, only_page=0)
    result = pdfwork.redact(spread, first, **OPTIONS)[0]
    report = audit.run(spread, result, first, max_pages=100)
    assert failing(report) == {"tekst"} and check(report, "tekst")["found"] == 5
    assert all(item["page"] == 1 and item["text"] == NAME for item in report["remaining"])
    tops = sorted(round(item["rects"][0][1], 2) for item in report["remaining"])
    assert len(tops) == 5 and len(set(tops)) == 5, "each place is reported once, with its position"


def test_a_place_the_reviewer_left_open_on_purpose_is_counted_not_refused(spread):
    first = places(spread, NAME, only_page=0)
    result = pdfwork.redact(spread, first, **OPTIONS)[0]
    report = audit.run(spread, result, first, allowed={1: [[0, 0, 1, 1]]}, max_pages=100)
    assert report["ok"] is True and check(report, "tekst")["allowed"] == 5 and report["remaining"] == []


def test_short_codes_and_large_areas_are_not_searched_but_counted(source):
    half_page = {0: [{"rects": [[0, 0, 1, 0.5]], "label": "5.1.2.e", "text": ""}], 1: [{"rects": [[0.1, 0.09, 0.03, 0.02]], "label": "", "text": "Bi"}]}
    result = pdfwork.redact(source, half_page, **OPTIONS)[0]
    report = audit.run(source, result, half_page, max_pages=100)
    assert report["ok"] is True and check(report, "tekst")["searched"] == 0 and check(report, "tekst")["skipped"] == 2


def test_the_text_under_a_hand_drawn_bar_is_searched_too(spread):
    # A bar drawn by hand has no text of its own: the check reads what stood under it.
    drawn = {0: [{"rects": places(spread, NAME, only_page=0)[0][0]["rects"], "label": "5.1.2.e", "text": ""}]}
    result = pdfwork.redact(spread, drawn, **OPTIONS)[0]
    report = audit.run(spread, result, drawn, max_pages=100)
    assert check(report, "tekst")["searched"] == 1 and check(report, "tekst")["found"] == 5


def _photo(text: str):
    image = Image.new("RGB", (1400, 300), "white")
    try:
        font = ImageFont.load_default(size=64)
    except TypeError:
        font = ImageFont.load_default()
    ImageDraw.Draw(image).text((40, 100), text, fill="black", font=font)
    return lambda sheet: sheet.drawImage(ImageReader(image), 72, 500, width=420, height=90)


@pytest.mark.skipif(not ocr.available()["ocr"], reason="Tesseract is not installed")
def test_a_value_in_a_picture_is_read_with_ocr():
    document = pdf([(72, 760, "Van: Sanne Verbeek")], _photo("Foto: Sanne Verbeek"))
    first = places(document, NAME)
    assert list(first) == [0], "the picture has no text to find"
    result = pdfwork.redact(document, first, **OPTIONS)[0]
    without = audit.run(document, result, first, max_pages=100)
    assert without["ok"] is True and check(without, "ocr") == {"id": "ocr", "ok": True, "found": 0, "pages": 0, "notRead": 0, "available": False}
    report = audit.run(document, result, first, max_pages=100, language="nld", ocr_pages=5)
    assert failing(report) == {"ocr"} and check(report, "ocr")["pages"] == 2
    assert [(item["page"], item["text"]) for item in report["remaining"]] == [(1, NAME)]
    limited = audit.run(document, result, first, max_pages=100, language="nld", ocr_pages=1)
    assert limited["ok"] is True and check(limited, "ocr")["notRead"] == 1, "what was not read is reported, not hidden"


# --- The redaction itself leaves nothing for the check to find -----------------

def test_pages_that_are_copied_unchanged_lose_everything_that_is_not_the_page(source, bars):
    def dirt(writer):
        page = writer.pages[1]
        extra = StreamObject()
        extra._data = f"<rdf>{NAME}</rdf>".encode()
        extra[NameObject("/Type")] = NameObject("/Metadata")
        font = next(iter(page["/Resources"]["/Font"].values())).get_object()
        font[NameObject("/Metadata")] = writer._add_object(extra)
        page[NameObject("/PieceInfo")] = DictionaryObject({NameObject("/Editor"): DictionaryObject({NameObject("/Private"): TextStringObject(NAME)})})
        page[NameObject("/Resources")][NameObject("/Font")][NameObject("/F9")] = DictionaryObject({NameObject("/OC"): DictionaryObject({NameObject("/Type"): NameObject("/OCG")})})
    dirty = changed(source, dirt)
    assert NAME.encode() in dirty
    result = pdfwork.redact(dirty, bars, **OPTIONS)[0]
    assert audit.structure(result) == [] and audit.run(dirty, result, bars, max_pages=100)["ok"] is True
    assert "Bijlage: tekening" in PdfReader(io.BytesIO(result)).pages[1].extract_text(), "the page itself is still the original"


def test_a_document_with_layers_is_rebuilt_page_by_page(source, bars):
    layered = changed(source, _layer)
    result = pdfwork.redact(layered, bars, **OPTIONS)[0]
    assert all(len(page.images) == 1 for page in PdfReader(io.BytesIO(result)).pages)
    assert audit.run(layered, result, bars, max_pages=100)["ok"] is True


# --- Through the service -------------------------------------------------------

def test_the_service_refuses_the_export_and_says_where(spread):
    client = TestClient(service.create_app())
    first = places(spread, NAME, only_page=0)
    spec = {"redactions": [{"page": 0, "rects": first[0][0]["rects"], "label": "5.1.2.e", "text": NAME}]}
    response = client.post("/redact", files={"file": ("document.pdf", spread, "application/pdf")}, data={"spec": json.dumps(spec)})
    body = response.json()
    assert response.status_code == 422 and body["code"] == "VERIFICATION_FAILED" and len(body["report"]["remaining"]) == 5
    spec["allowed"] = [{"page": item["page"], "rects": item["rects"]} for item in body["report"]["remaining"]]
    response = client.post("/redact", files={"file": ("document.pdf", spread, "application/pdf")}, data={"spec": json.dumps(spec)})
    report = json.loads(response.headers["x-anonimiseren-report"])
    assert response.status_code == 200 and report["ok"] is True and check(report, "tekst")["allowed"] == 5 and "remaining" not in report


@pytest.mark.parametrize("extra", [{"allowed": "alles"}, {"allowed": [{"page": 9, "rects": [[0, 0, 1, 1]]}]}, {"auditOcrPages": -1}, {"auditOcrPages": True}, {"auditOcr": 5}])
def test_the_service_validates_the_fields_of_the_check(source, extra):
    client = TestClient(service.create_app())
    response = client.post("/redact", files={"file": ("document.pdf", source, "application/pdf")}, data={"spec": json.dumps({"redactions": [], **extra})})
    assert response.status_code == 400 and response.json() == {"code": "INVALID_INPUT"}


def test_packed_parts_are_unpacked_before_searching():
    packed = b"1 0 obj\n<< /Length 9 >>\nstream\n" + zlib.compress(b"(Sanne Verbeek) Tj") + b"\nendstream\nendobj\n"
    assert audit.in_bytes(packed, {"sanneverbeek": NAME}) == {"sanneverbeek"}
    picture = b"1 0 obj\n<< /Subtype /Image /Length 9 >>\nstream\n" + b"sanne verbeek" + b"\nendstream\nendobj\n"
    assert audit.in_bytes(picture, {"sanneverbeek": NAME}) == set(), "pixel data is checked as a picture, not as text"


# --- Searching with patterns, and the legend page --------------------------------

def found(text: str, regex) -> list[str]:
    page = pdfwork.PageText(595, 842, text, [(0, 0, 0.01, 0.01) if not char.isspace() else None for char in text])
    return [text[start:end] for start, end in pdfwork.find_regex(page, regex)]


@pytest.mark.parametrize("pattern,text,expected", [
    ("Z-####-######", "Zaak Z-2026-004512 en z-2025-000001, niet Z-26-1 of XZ-2026-004512.", ["Z-2026-004512", "z-2025-000001"]),
    ("@@-###-@", "Kentekens GH-123-K en AB-12-CD.", ["GH-123-K"]),
    ("dhr. *", "Gesproken met dhr. Jansen en dhr.  De Wit.", ["dhr. Jansen", "dhr.  De"]),
    ("#### @@", "Postcode 5911 AB, 6211AB en 12345 AB.", ["5911 AB"]),
    ("factuur ######", "Factuur 204511 en factuur 20451.", ["Factuur 204511"]),
])
def test_a_pattern_of_the_reviewer_finds_what_fits_and_nothing_else(pattern, text, expected):
    assert found(text, pdfwork.pattern_regex(pattern)) == expected


@pytest.mark.parametrize("pattern", ["*", "**", "#", "a", "Jansen", "* *", "x" * 81, ""])
def test_a_pattern_that_says_too_little_is_refused(pattern):
    assert pdfwork.pattern_regex(pattern) is None


def test_a_pattern_is_text_not_a_regular_expression():
    assert found("prijs (ab+)+$ en aab", pdfwork.pattern_regex("(@@+)+$")) == ["(ab+)+$"]
    assert found("a.b axb", pdfwork.pattern_regex("@.@")) == ["a.b"]


@pytest.mark.parametrize("preset,text,expected", [
    ("bedrag", "Kosten € 1.250,00, €58 en 12 procent; 3.500 euro en 99,95 EUR. Artikel 12.", ["€ 1.250,00", "€58", "3.500 euro", "99,95 EUR"]),
    ("datum", "Op 12 maart 2026 en 03-04-2026, ook 1/2/26. Niet 2026 of 12 procent.", ["12 maart 2026", "03-04-2026", "1/2/26"]),
    ("nummer", "Dossier 20451177, tel 06 1234 5678, jaar 2026, bedrag 1.250,00.", ["20451177", "06 1234 5678"]),
])
def test_the_ready_made_searches(preset, text, expected):
    assert found(text, pdfwork.PRESETS[preset]) == expected


def test_the_service_searches_with_a_pattern_or_a_ready_made_search():
    client = TestClient(service.create_app())
    document = pdf([(72, 760, "Zaak Z-2026-004512, kosten € 1.250,00, besluit van 12 maart 2026."), (72, 740, "Ook zaak Z-2025-000001.")])
    post = lambda items: client.post("/find", files={"file": ("document.pdf", document, "application/pdf")}, data={"spec": json.dumps({"items": items})})  # noqa: E731
    matches = post([{"pattern": "Z-####-######"}, {"preset": "bedrag"}, {"preset": "datum"}, {"text": "kosten"}]).json()["matches"]
    assert [(match["item"], match["text"]) for match in matches] == [(0, "Z-2026-004512"), (0, "Z-2025-000001"), (1, "€ 1.250,00"), (2, "12 maart 2026"), (3, "kosten")]
    assert all(match["rects"] for match in matches)
    for bad in ([{"pattern": "*"}], [{"preset": "alles"}], [{"pattern": 5}]):
        response = post(bad)
        assert response.status_code == 400 and response.json() == {"code": "INVALID_PATTERN"}
    for bad in ([{"text": "kosten", "pattern": "Z-##"}], [{}]):
        assert post(bad).json() == {"code": "INVALID_INPUT"}


LEGEND = [{"code": "5.1.2.e", "text": "Eerbiediging van de persoonlijke levenssfeer (art. 5.1 lid 2 onder e Woo)", "count": 1}]


def test_the_legend_is_a_closing_page_and_passes_the_final_check(source, bars):
    client = TestClient(service.create_app())
    spec = {"redactions": [{"page": 0, "rects": bars[0][0]["rects"], "label": "5.1.2.e", "text": NAME}], "legend": LEGEND}
    response = client.post("/redact", files={"file": ("document.pdf", source, "application/pdf")}, data={"spec": json.dumps(spec)})
    report = json.loads(response.headers["x-anonimiseren-report"])
    assert response.status_code == 200 and report["ok"] is True and report["pages"] == 3
    pages = PdfReader(io.BytesIO(response.content)).pages
    last = pages[2].extract_text()
    assert "Legenda bij de gelakte passages" in last and "5.1.2.e" in last and "persoonlijke levenssfeer" in last
    assert pages[2].mediabox == pages[1].mediabox and "Bijlage: tekening" in pages[1].extract_text()


def test_a_redacted_word_that_also_stands_in_the_legend_does_not_block_the_export():
    document = pdf([(72, 760, "Het gaat om de persoonlijke levenssfeer van de aanvrager.")])
    place = places(document, "persoonlijke levenssfeer")
    spec = {"redactions": [{"page": 0, "rects": place[0][0]["rects"], "label": "5.1.2.e", "text": "persoonlijke levenssfeer"}], "legend": LEGEND}
    client = TestClient(service.create_app())
    response = client.post("/redact", files={"file": ("document.pdf", document, "application/pdf")}, data={"spec": json.dumps(spec)})
    report = json.loads(response.headers["x-anonimiseren-report"])
    assert response.status_code == 200 and check(report, "tekst")["allowed"] == 1


@pytest.mark.parametrize("legend", ["alles", [{"code": "5.1.2.e", "text": "x"}], [{"code": "<b>", "text": "x", "count": 1}], [{"code": "5.1.2.e", "text": "regel\nregel", "count": 1}], [{"code": "5.1.2.e", "text": "x", "count": -1}]])
def test_the_service_validates_the_legend(source, legend):
    client = TestClient(service.create_app())
    response = client.post("/redact", files={"file": ("document.pdf", source, "application/pdf")}, data={"spec": json.dumps({"redactions": [], "legend": legend})})
    assert response.status_code == 400 and response.json() == {"code": "INVALID_INPUT"}
