"""Tests of the detection service of the Anonimiseren app, on synthetic
documents only. They need the dependencies of services/anonimiseren:

    pip install -r services/anonimiseren/requirements-test.txt
    pytest tests/anonimiseren
"""
import io
import json

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pypdf import PdfReader, PdfWriter
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

import app as service
import convert
import detect
import mail
import msg
import office
import pdfwork
from make_sample_pdf import build
import make_msg


@pytest.fixture(scope="module")
def sample() -> bytes:
    buffer = io.BytesIO()
    build(buffer)
    return buffer.getvalue()


@pytest.fixture()
def client() -> TestClient:
    return TestClient(service.create_app())


def post(client, path, pdf, spec=None, **fields):
    data = dict(fields)
    if spec is not None:
        data["spec"] = json.dumps(spec)
    return client.post(path, files={"file": ("document.pdf", pdf, "application/pdf")}, data=data)


def page_texts(pdf: bytes) -> list[str]:
    return [" ".join(page.text.split()) for page in service._pages(pdf, 100)]


def kinds(text: str) -> set[tuple[str, str]]:
    return {(hit["kind"], text[hit["start"]:hit["end"]]) for hit in detect.detect(text)}


def test_local_detection_finds_dutch_personal_data():
    text = (
        "De heer P.J. van der Linden (pj.vanderlinden@voorbeeld.example, 06-12345678) woont aan de Molenweg 14, "
        "5911 AB Venlo. BSN 111222333, rekening NL91 ABNA 0417 1643 00, kenteken GH-123-K, geboren op 4 mei 1980. "
        "Mevrouw Fatima El Amrani en gedeputeerde Maarten de Wit waren aanwezig."
    )
    found = kinds(text)
    for expected in [
        ("naam", "P.J. van der Linden"), ("email", "pj.vanderlinden@voorbeeld.example"), ("telefoon", "06-12345678"),
        ("adres", "Molenweg 14"), ("adres", "5911 AB"), ("bsn", "111222333"), ("iban", "NL91 ABNA 0417 1643 00"),
        ("kenteken", "GH-123-K"), ("geboortedatum", "4 mei 1980"), ("naam", "Fatima El Amrani"), ("naam", "Maarten de Wit"),
    ]:
        assert expected in found, expected


def test_detection_leaves_ordinary_text_alone():
    text = "Op 3 maart 2026 is de aanvraag ontvangen. De uitbouw is 3,5 meter diep. Bel het team via 14 077. Factuur DE00 1234 0000 0000 0000 00."
    found = kinds(text)
    assert not {kind for kind, _ in found} & {"bsn", "iban", "kenteken", "geboortedatum", "naam"}, found
    # A number that fails the BSN check or the IBAN checksum is not proposed.
    assert ("bsn", "123456789") not in kinds("Dossiernummer 123456789 is afgesloten.")
    # A Dutch account number with a typing error is still proposed: a person decides.
    assert ("iban", "NL00 TEST 0000 0000 00") in kinds("Factuur NL00 TEST 0000 0000 00.")
    assert detect.detect("") == [] and detect.detect("   \n ") == []


def test_hits_do_not_overlap_and_stay_inside_the_text():
    text = "Contact: Sanne Verbeek <s.verbeek@gemeente-voorbeeld.example>, 06-12345678."
    hits = detect.detect(text)
    assert hits == sorted(hits, key=lambda hit: hit["start"])
    for first, second in zip(hits, hits[1:]):
        assert first["end"] <= second["start"]
    assert all(0 <= hit["start"] < hit["end"] <= len(text) for hit in hits)


def test_analyze_returns_pages_and_proposals_with_positions(client, sample):
    body = post(client, "/analyze", sample).json()
    assert [page["hasText"] for page in body["pages"]] == [True, True, True]
    assert body["texts"] is None, "page text is only returned when asked for"
    found = {(finding["page"], finding["kind"], finding["text"]) for finding in body["findings"]}
    for expected in [(0, "naam", "Sanne Verbeek"), (0, "bsn", "111222333"), (0, "iban", "NL91 ABNA 0417 1643 00"), (0, "telefoon", "06-12345678"),
                     (0, "email", "s.verbeek@gemeente-voorbeeld.example"), (2, "kenteken", "GH-123-K"), (2, "adres", "Molenweg 14")]:
        assert expected in found, expected
    for finding in body["findings"]:
        for x, y, w, h in finding["rects"]:
            assert 0 <= x < x + w <= 1.0001 and 0 <= y < y + h <= 1.0001
            assert h < 0.05, "one line of text, not a block"
    texts = post(client, "/analyze", sample, {"texts": True}).json()["texts"]
    assert len(texts) == 3 and "Molenweg 14" in texts[0]


def test_find_locates_every_occurrence_and_respects_the_page(client, sample):
    body = post(client, "/find", sample, {"items": [{"text": "molenweg   14"}, {"text": "Sanne", "page": 2}, {"text": "komt niet voor"}, {"text": "aanvraag"}]}).json()
    by_item = {}
    for match in body["matches"]:
        by_item.setdefault(match["item"], []).append(match)
    assert [match["page"] for match in by_item[0]] == [0, 0, 1, 2], "case and spacing are ignored"
    assert [match["page"] for match in by_item[1]] == [2]
    assert 2 not in by_item
    # Whole words: "aanvraag" does not match inside "aanvrager".
    assert all(match["text"].lower() == "aanvraag" for match in by_item[3])
    assert post(client, "/find", sample, {"items": []}).status_code == 400
    assert post(client, "/find", sample, {"items": [{"text": "x"}]}).status_code == 400


def test_render_gives_a_png_of_the_requested_width(client, sample):
    response = post(client, "/render", sample, page="1", width="600")
    assert response.headers["content-type"] == "image/png"
    assert Image.open(io.BytesIO(response.content)).width == 600
    assert post(client, "/render", sample, page="3", width="600").status_code == 404
    assert post(client, "/render", sample, page="0", width="50").status_code == 400


def redactions_for(client, pdf, wanted):
    body = post(client, "/analyze", pdf).json()
    return [{"page": f["page"], "rects": f["rects"], "label": "5.1.2.e"} for f in body["findings"] if wanted(f)]


def decided(client, pdf, wanted):
    """A reviewer who redacts what `wanted` picks and decides "do not redact" for the rest."""
    body = post(client, "/analyze", pdf).json()
    return {
        "redactions": [{"page": f["page"], "rects": f["rects"], "label": "5.1.2.e", "text": f["text"]} for f in body["findings"] if wanted(f)],
        "allowed": [{"page": f["page"], "rects": f["rects"]} for f in body["findings"] if not wanted(f)],
    }


def test_redacted_text_is_gone_and_the_rest_stays_searchable(client, sample):
    before = page_texts(sample)
    assert "Sanne Verbeek" in before[0] and "111222333" in before[0]
    response = post(client, "/redact", sample, decided(client, sample, lambda f: f["page"] == 0))
    assert response.status_code == 200 and response.content.startswith(b"%PDF-")
    report = json.loads(response.headers["x-anonimiseren-report"])
    assert (report["ok"], report["pages"], report["redactedPages"], report["textUnderBars"], report["hiddenWords"]) == (True, 3, 1, 0, 0)
    assert [check["id"] for check in report["checks"]] == ["tekst", "ocr", "bytes", "structuur", "pixels"] and all(check["ok"] for check in report["checks"])
    assert "remaining" not in report, "the report that travels with the file names no text"
    after = page_texts(response.content)
    for secret in ["Sanne", "Verbeek", "111222333", "NL91", "06-12345678", "Linden", "s.verbeek", "El Amrani"]:
        assert secret not in after[0], secret
    assert "Onderwerp: Aanvraag omgevingsvergunning" in after[0], "text outside the bars is still text"
    # Not only the text layer: the raw file has no trace of the strings either.
    reader = PdfReader(io.BytesIO(response.content))
    for name in ["Verbeek", "111222333"]:
        assert name.encode() not in reader.pages[0].get_contents().get_data()
    # Pages without redactions keep their original, sharp content.
    assert after[1] == before[1] and after[2] == before[2]
    assert not reader.pages[0].get("/Annots")


def test_the_bars_are_painted_into_the_page_image(client, sample):
    redactions = redactions_for(client, sample, lambda f: f["page"] == 0 and f["text"] == "111222333")
    x, y, w, h = redactions[0]["rects"][0]
    for style, expected in [("zwart", lambda pixel: max(pixel) < 40), ("wit", lambda pixel: min(pixel) > 215)]:
        response = post(client, "/redact", sample, {"redactions": redactions, "style": style, "labels": False, "dpi": 100})
        image = Image.open(io.BytesIO(post(client, "/render", response.content, page="0", width="1000").content)).convert("RGB")
        centre = image.getpixel((int((x + w / 2) * image.width), int((y + h / 2) * image.height)))
        assert expected(centre), (style, centre)


def test_document_properties_notes_and_attachments_do_not_come_along(client, sample):
    reader = PdfReader(io.BytesIO(sample))
    assert reader.metadata.author == "S. Verbeek"
    writer = PdfWriter(clone_from=reader)
    writer.add_attachment("notitie.txt", b"Telefoon van Sanne: 06-12345678")
    from pypdf.annotations import FreeText
    writer.add_annotation(page_number=1, annotation=FreeText(text="Opmerking van Hakan Yilmaz", rect=(50, 50, 300, 100)))
    buffer = io.BytesIO()
    writer.write(buffer)
    source = buffer.getvalue()
    assert PdfReader(io.BytesIO(source)).attachments and b"Opmerking van Hakan" in source
    for mode in ("hybride", "beeld"):
        first = redactions_for(client, source, lambda f: f["page"] == 0)[0]
        response = post(client, "/redact", source, {"mode": mode, **decided(client, source, lambda f: f["page"] == 0 and f["rects"] == first["rects"])})
        assert response.status_code == 200
        result = PdfReader(io.BytesIO(response.content))
        assert result.metadata.author is None and result.metadata.title is None
        assert dict(result.metadata) == {"/Producer": "GovChat-NL Anonimiseren"}
        assert not result.attachments and len(result.pages) == 3
        assert all(not page.get("/Annots") for page in result.pages)
        for trace in [b"Telefoon van Sanne", b"S. Verbeek", b"Opmerking van Hakan"]:
            assert trace not in response.content, (mode, trace)


def test_image_mode_rebuilds_every_page(client, sample):
    response = post(client, "/redact", sample, {"mode": "beeld", "dpi": 100, "redactions": []})
    reader = PdfReader(io.BytesIO(response.content))
    assert all(len(page.images) == 1 for page in reader.pages)
    assert "Interne notitie" in page_texts(response.content)[1], "the invisible text layer keeps the page searchable"


def scanned_pdf() -> bytes:
    picture = Image.new("RGB", (600, 800), "white")
    for x in range(100, 300):
        for y in range(100, 110):
            picture.putpixel((x, y), (0, 0, 0))
    image = io.BytesIO()
    picture.save(image, format="PNG")
    image.seek(0)
    from reportlab.lib.utils import ImageReader
    buffer = io.BytesIO()
    sheet = canvas.Canvas(buffer, pagesize=A4)
    sheet.drawImage(ImageReader(image), 0, 0, width=A4[0], height=A4[1])
    sheet.showPage()
    sheet.save()
    return buffer.getvalue()


def test_a_scan_has_no_proposals_but_can_be_redacted_by_hand(client):
    scan = scanned_pdf()
    body = post(client, "/analyze", scan).json()
    assert body["pages"][0]["hasText"] is False and body["findings"] == []
    response = post(client, "/redact", scan, {"redactions": [{"page": 0, "rects": [[0.1, 0.1, 0.4, 0.05]], "label": "5.1.2.e"}]})
    assert response.status_code == 200
    image = Image.open(io.BytesIO(post(client, "/render", response.content, page="0", width="600").content)).convert("RGB")
    assert max(image.getpixel((60 + 12, 80 + 6))) < 40, "the hand-drawn bar covers the scanned ink"


def test_rotated_pages_keep_their_orientation(client):
    buffer = io.BytesIO()
    sheet = canvas.Canvas(buffer, pagesize=(A4[1], A4[0]))
    sheet.setFont("Helvetica", 12)
    sheet.drawString(100, 300, "Liggende pagina met Sanne Verbeek erop.")
    sheet.showPage()
    sheet.save()
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(buffer.getvalue())))
    writer.pages[0].rotate(90)
    rotated = io.BytesIO()
    writer.write(rotated)
    body = post(client, "/analyze", rotated.getvalue()).json()
    page = body["pages"][0]
    assert page["width"] < page["height"], "the size is that of the page as displayed"
    name = next(f for f in body["findings"] if f["text"] == "Sanne Verbeek")
    x, y, w, h = name["rects"][0]
    assert h > w, "the text runs vertically on the displayed page"
    response = post(client, "/redact", rotated.getvalue(), {"redactions": [{"page": 0, "rects": name["rects"], "label": "5.1.2.e"}]})
    assert json.loads(response.headers["x-anonimiseren-report"])["ok"] is True
    assert "Verbeek" not in page_texts(response.content)[0]


@pytest.mark.parametrize("payload,status,code", [
    (b"PK\x03\x04 geen pdf", 415, "UNSUPPORTED_FORMAT"),
    (b"%PDF-1.4\nkapot", 422, "UNREADABLE_DOCUMENT"),
    (b"", 422, "EMPTY_DOCUMENT"),
])
def test_bad_files_get_a_code_not_a_traceback(client, payload, status, code):
    response = post(client, "/analyze", payload)
    assert response.status_code == status and response.json() == {"code": code}


def test_encrypted_and_oversized_documents_are_refused(client, sample):
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(sample)))
    writer.encrypt("geheim")
    buffer = io.BytesIO()
    writer.write(buffer)
    response = post(client, "/analyze", buffer.getvalue())
    assert response.status_code == 422 and response.json()["code"] in {"ENCRYPTED_DOCUMENT", "UNREADABLE_DOCUMENT"}
    assert post(client, "/analyze", sample, {"maxPages": 2}).json() == {"code": "TOO_MANY_PAGES"}


@pytest.mark.parametrize("spec", [
    {"redactions": [{"page": 9, "rects": [[0.1, 0.1, 0.1, 0.1]]}]},
    {"redactions": [{"page": 0, "rects": [[0.1, 0.1, 0, 0.1]]}]},
    {"redactions": [{"page": 0, "rects": [[0.1, 0.1, 0.1]]}]},
    {"redactions": [{"page": 0, "rects": [[0.1, 0.1, 0.1, 0.1]], "label": "<script>"}]},
    {"redactions": [{"page": True, "rects": [[0.1, 0.1, 0.1, 0.1]]}]},
    {"redactions": "alles"},
    {"redactions": [], "mode": "origineel"},
    {"redactions": [], "dpi": 1200},
])
def test_redact_validates_its_input(client, sample, spec):
    assert post(client, "/redact", sample, spec).status_code == 400


def test_a_result_with_text_under_a_bar_is_never_handed_out(client, sample, monkeypatch):
    # A redaction that paints the bar but forgets to leave the words under it out of the text layer.
    keep_everything = pdfwork._words
    monkeypatch.setattr(pdfwork, "_words", lambda page, rects, hidden=(): keep_everything(page, [], hidden))
    response = post(client, "/redact", sample, {"redactions": [{"page": 0, "rects": [[0.1, 0.1, 0.5, 0.05]]}]})
    body = response.json()
    assert response.status_code == 422 and body["code"] == "VERIFICATION_FAILED" and body["report"]["ok"] is False
    assert [check["id"] for check in body["report"]["checks"] if not check["ok"]] == ["tekst"] and body["report"]["textUnderBars"] > 0


def test_verification_notices_text_that_was_left_behind(sample):
    report = pdfwork.verify(sample, {0: [{"rects": [[0.0, 0.0, 1.0, 0.5]]}]}, 100)
    assert report["ok"] is False and report["textUnderBars"] > 100


def test_the_optional_token_is_enforced(sample, monkeypatch):
    monkeypatch.setattr(service, "TOKEN", "synthetic-token")
    client = TestClient(service.create_app())
    files = {"file": ("document.pdf", sample, "application/pdf")}
    assert client.post("/analyze", files=files).status_code == 401
    assert client.post("/analyze", files=files, headers={"Authorization": "Bearer verkeerd"}).status_code == 401
    assert client.post("/analyze", files=files, headers={"Authorization": "Bearer synthetic-token"}).status_code == 200
    assert client.get("/health").json()["ok"] is True


def _pdf(draw, size=A4) -> bytes:
    buffer = io.BytesIO()
    sheet = canvas.Canvas(buffer, pagesize=size)
    draw(sheet)
    sheet.save()
    return buffer.getvalue()


def _text(pdf: bytes) -> str:
    return " ".join(page.extract_text() or "" for page in PdfReader(io.BytesIO(pdf)).pages)


def test_text_nobody_sees_is_reported_and_never_comes_along(client):
    def draw(sheet):
        sheet.drawString(72, 760, "Zichtbare tekst zonder gegevens.")
        sheet.setFillColorRGB(1, 1, 1)
        sheet.drawString(72, 700, "Witte tekst: Hakan Yilmaz BSN 111222333")
        sheet.setFillColorRGB(0, 0, 0)
        sheet.drawString(72, 640, "Onder een vlak: Sanne Verbeek 06-12345678")
        sheet.rect(68, 634, 340, 20, fill=1)
        sheet.drawString(560, 580, "Loopt van de pagina af: Fatima El Amrani")
        sheet.showPage()
        sheet.drawString(72, 760, "Een gewone tweede pagina.")
    pdf = _pdf(draw)
    analysis = post(client, "/analyze", pdf).json()
    assert [page["hiddenWords"] > 0 for page in analysis["pages"]] == [True, False]
    # Hidden personal data is still proposed: a person decides, nothing is skipped silently.
    assert {"Hakan Yilmaz", "111222333", "Sanne Verbeek"} <= {finding["text"] for finding in analysis["findings"]}
    assert all(0 <= x <= 1 and 0 <= y <= 1 and x + w <= 1.00001 and y + h <= 1.00001 for finding in analysis["findings"] for x, y, w, h in finding["rects"])
    # Without a single bar the page is still rebuilt, and only what a reader sees is searchable.
    response = post(client, "/redact", pdf, {"redactions": []})
    assert response.status_code == 200
    assert json.loads(response.headers["X-Anonimiseren-Report"])["hiddenWords"] >= 8
    text = _text(response.content)
    assert "Zichtbare tekst" in text and "gewone tweede pagina" in text
    for secret in ("Yilmaz", "111222333", "Verbeek", "12345678", "Amrani"):
        assert secret not in text and secret.encode() not in response.content
    # Faint but readable text is not treated as hidden.
    faint = _pdf(lambda sheet: (sheet.setFillColorRGB(0.8, 0.8, 0.8), sheet.drawString(72, 700, "Lichtgrijze tekst van Sanne Verbeek")))
    assert post(client, "/analyze", faint).json()["pages"][0]["hiddenWords"] == 0


def test_a_passage_that_runs_off_the_page_can_be_redacted(client):
    pdf = _pdf(lambda sheet: sheet.drawString(72, 700, "Een lange regel over de heer P.J. van der Linden met BSN 111222333 aan de Molenweg 14, 5911 AB Venlo, telefoon 06-12345678."))
    analysis = post(client, "/analyze", pdf).json()
    redactions = [{"page": f["page"], "rects": f["rects"], "label": "5.1.2.e"} for f in analysis["findings"]]
    assert redactions
    response = post(client, "/redact", pdf, {"redactions": redactions})
    assert response.status_code == 200
    assert "111222333" not in _text(response.content) and "12345678" not in _text(response.content)


def test_names_numbers_and_addresses_continue_on_the_next_line(client):
    def draw(sheet):
        for index, line in enumerate([
            "Het bezwaar is ingediend door mevrouw Fatima El",
            "Amrani en de heer Pieter-Jan van der Lin-",
            "den. Zijn rekening is NL91 ABNA 0417",
            "1643 00 en zijn e-mail is pj.vanderlinden@voor-",
            "beeld.example.",
            "",
            "Met vriendelijke groet,",
            "Sophie van Dijk",
            "Beleidsmedewerker",
        ]):
            sheet.drawString(72, 760 - 16 * index, line)
    found = {(f["kind"], f["text"].replace("­", "")) for f in post(client, "/analyze", _pdf(draw)).json()["findings"]}
    assert {("naam", "Fatima El Amrani"), ("naam", "Pieter-Jan van der Linden"), ("iban", "NL91 ABNA 0417 1643 00"), ("email", "pj.vanderlinden@voorbeeld.example"), ("naam", "Sophie van Dijk")} <= found
    assert not any("Beleidsmedewerker" in text for _, text in found)


def test_a_very_large_sheet_is_rendered_less_sharp_instead_of_refused(client):
    pdf = _pdf(lambda sheet: (sheet.setFont("Helvetica", 40), sheet.drawString(100, 3300, "Kaart van de heer P.J. van der Linden, BSN 111222333")), size=(2384, 3370))
    analysis = post(client, "/analyze", pdf).json()
    response = post(client, "/redact", pdf, {"dpi": 300, "redactions": [{"page": 0, "rects": f["rects"], "label": "5.1.1.e"} for f in analysis["findings"]]})
    assert response.status_code == 200 and "111222333" not in _text(response.content)


def test_leading_junk_before_the_header_is_accepted(client, sample):
    assert post(client, "/analyze", b"\x00\x00rommel\n" + sample).json()["findings"]


def _scan(lines, rotate=0) -> Image.Image:
    from PIL import ImageDraw, ImageFont
    image = Image.new("RGB", (1240, 1754), "white")
    draw = ImageDraw.Draw(image)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 30)
    except OSError:
        font = ImageFont.load_default(30)
    for index, line in enumerate(lines):
        draw.text((130, 160 + 60 * index), line, fill="black", font=font)
    return image.rotate(rotate, expand=True, fillcolor="white") if rotate else image


def _scanned_pdf(*images) -> bytes:
    from reportlab.lib.utils import ImageReader
    buffer = io.BytesIO()
    sheet = canvas.Canvas(buffer, pagesize=A4)
    for image in images:
        sheet.drawImage(ImageReader(image), 0, 0, A4[0], A4[1])
        sheet.showPage()
    sheet.save()
    return buffer.getvalue()


import os  # noqa: E402
import ocr  # noqa: E402

needs_ocr = pytest.mark.skipif(not ocr.available()["ocr"] and not os.environ.get("ANONIMISEREN_REQUIRE_OCR"), reason="Tesseract is not installed on this machine; CI installs it")


@needs_ocr
def test_a_scan_is_read_by_ocr_proposed_redacted_and_stays_searchable(client):
    pdf = _scanned_pdf(_scan(["Gemeente Voorbeeld, afdeling Vergunningen", "Betreft: aanvraag van Sanne Verbeek", "Molenweg 14, 5911 AB Venlo", "BSN 111222333, telefoon 06-12345678"]))
    assert client.get("/health").json()["ocr"] is True
    plain = post(client, "/analyze", pdf).json()
    assert plain["pages"][0]["hasText"] is False and plain["pages"][0]["ocr"] == "" and plain["findings"] == []
    analysis = post(client, "/analyze", pdf, {"ocr": "nld+eng", "texts": True}).json()
    assert analysis["pages"][0]["ocr"] == "pagina" and analysis["pages"][0]["hasText"] is False
    found = {(f["kind"], f["text"]) for f in analysis["findings"]}
    assert {("naam", "Sanne Verbeek"), ("bsn", "111222333"), ("telefoon", "06-12345678"), ("adres", "Molenweg 14")} <= found
    assert all(0 <= x and 0 <= y and x + w <= 1.0001 and y + h <= 1.0001 for f in analysis["findings"] for x, y, w, h in f["rects"])
    # The bar lies on the name: the pixels there turn black.
    name = next(f for f in analysis["findings"] if f["text"] == "Sanne Verbeek")
    matches = post(client, "/find", pdf, {"items": [{"text": "verbeek"}], "ocr": "nld+eng"}).json()["matches"]
    assert len(matches) == 1 and post(client, "/find", pdf, {"items": [{"text": "verbeek"}]}).json()["matches"] == []
    redactions = [{"page": 0, "rects": f["rects"], "label": "5.1.2.e"} for f in analysis["findings"]]
    response = post(client, "/redact", pdf, {"redactions": redactions, "ocr": "nld+eng"})
    assert response.status_code == 200 and json.loads(response.headers["X-Anonimiseren-Report"])["ok"] is True
    text = _text(response.content)
    assert "Vergunningen" in text and "aanvraag" in text, "the readable words are searchable in the result"
    for secret in ("Verbeek", "111222333", "12345678", "Molenweg"):
        assert secret not in text
    with pdfwork.LOCK:
        document = pdfwork.open_document(response.content, 10)
        image = pdfwork.render_page(document[0], 1000)
        document.close()
    x, y, w, h = name["rects"][0]
    assert image.convert("L").getpixel((int((x + w * 0.1) * image.width), int((y + h / 2) * image.height))) < 60
    # Read again without OCR, the result of an unread scan has no text layer at all.
    assert _text(post(client, "/redact", pdf, {"redactions": redactions}).content).strip() == ""


@needs_ocr
def test_text_inside_a_picture_on_a_page_with_text_is_read_too(client):
    from reportlab.lib.utils import ImageReader

    def draw(sheet):
        sheet.drawString(72, 780, "Bijlage bij het besluit, zie de afbeelding hieronder.")
        sheet.drawImage(ImageReader(_scan(["Paspoort van Hakan Yilmaz", "BSN 111222333"]).crop((0, 100, 1240, 400))), 72, 500, 420, 102)
        sheet.showPage()
        sheet.drawString(72, 780, "Een pagina zonder afbeelding van Sanne Verbeek.")
    pdf = _pdf(draw)
    plain = post(client, "/analyze", pdf).json()
    assert [page["images"] for page in plain["pages"]] == [True, False]
    assert not any(f["text"] == "111222333" for f in plain["findings"])
    analysis = post(client, "/analyze", pdf, {"ocr": "nld", "pages": [0]}).json()
    assert analysis["pages"][0]["ocr"] == "afbeeldingen" and analysis["pages"][0]["hasText"] is True
    assert analysis["pages"][1] == {"width": 595.28, "height": 841.89, "skipped": True}
    assert {"111222333", "Hakan Yilmaz"} <= {f["text"] for f in analysis["findings"]} and all(f["page"] == 0 for f in analysis["findings"])
    redactions = [{"page": 0, "rects": f["rects"], "label": "5.1.1.e"} for f in analysis["findings"]]
    text = _text(post(client, "/redact", pdf, {"redactions": redactions, "ocr": "nld"}).content)
    assert "Bijlage bij het besluit" in text and "Paspoort" in text and "111222333" not in text and "Yilmaz" not in text


def test_ocr_options_are_validated_and_ignored_when_not_installed(client, sample, monkeypatch):
    assert post(client, "/analyze", sample, {"pages": []}).status_code == 400
    assert post(client, "/analyze", sample, {"pages": [-1]}).status_code == 400
    assert post(client, "/analyze", sample, {"ocr": "x" * 80}).status_code == 400
    monkeypatch.setattr(ocr, "_available", {"ocr": False, "languages": []})
    scan = _scanned_pdf(_scan(["Sanne Verbeek"]))
    analysis = post(client, "/analyze", scan, {"ocr": "nld"}).json()
    assert analysis["pages"][0]["ocr"] == "" and analysis["findings"] == []
    assert client.get("/health").json() == {"ok": True, "ocr": False, "languages": [], "office": office.available()}


def picture(size=(1654, 2339), mode="RGB") -> Image.Image:
    """An invented letter as a picture, as a scanner or phone would deliver it."""
    from PIL import ImageDraw, ImageFont
    image = Image.new("RGB", size, "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype("DejaVuSans.ttf", round(size[0] / 48))
    for row, line in enumerate(["Gemeente Voorbeeldstad", "Aan: mevrouw Sanne Verbeek", "Molenweg 14, 6211 AB Maastricht", "U bereikt de behandelaar op 06-12345678.", "Uw BSN 123456782 is bij ons bekend."]):
        draw.text((size[0] * 0.09, size[1] * (0.07 + row * 0.03)), line, fill="black", font=font)
    return image.convert(mode)


def saved(image: Image.Image, format: str, **options) -> bytes:
    output = io.BytesIO()
    image.save(output, format=format, **options)
    return output.getvalue()


def convert_file(client, data: bytes, spec=None):
    return client.post("/convert", files={"file": ("upload", data, "application/octet-stream")}, data={"spec": json.dumps(spec or {})})


@pytest.mark.parametrize("format,mode,options", [
    ("PNG", "RGB", {"dpi": (200, 200)}), ("JPEG", "RGB", {"dpi": (200, 200)}), ("JPEG", "CMYK", {}), ("TIFF", "L", {"compression": "tiff_lzw"}),
    ("TIFF", "1", {"compression": "group4"}), ("BMP", "RGB", {}), ("WEBP", "RGB", {}), ("PNG", "P", {}), ("PNG", "RGBA", {}),
])
def test_a_picture_becomes_a_one_page_pdf(client, format, mode, options):
    response = convert_file(client, saved(picture(mode=mode), format, **options))
    assert response.status_code == 200 and response.headers["content-type"] == "application/pdf"
    pages = PdfReader(io.BytesIO(response.content)).pages
    assert len(pages) == 1
    width, height = float(pages[0].mediabox.width), float(pages[0].mediabox.height)
    assert 590 < width < 600 and 838 < height < 846
    assert page_texts(response.content) == [""]


def test_a_tiff_with_more_pages_keeps_every_page_and_respects_the_limit(client):
    data = saved(picture(), "TIFF", save_all=True, append_images=[picture(), picture((2339, 1654))], compression="tiff_lzw")
    pages = PdfReader(io.BytesIO(convert_file(client, data).content)).pages
    assert [float(page.mediabox.width) > float(page.mediabox.height) for page in pages] == [False, False, True]
    response = convert_file(client, data, {"maxPages": 2})
    assert response.status_code == 413 and response.json() == {"code": "TOO_MANY_PAGES"}


def test_a_photo_is_turned_upright_fitted_on_a4_and_loses_what_the_file_said_about_it(client):
    exif = Image.Exif()
    exif[0x0112] = 6  # the camera was held on its side
    exif[0x010F] = "Verzonnen Camerafabriek"
    exif[0x013B] = "Verzonnen Fotograaf"
    data = saved(picture((1200, 1600)).rotate(90, expand=True), "JPEG", exif=exif, dpi=(72, 72), comment=b"verzonnen opmerking in het bestand")
    assert b"Verzonnen Fotograaf" in data and b"verzonnen opmerking" in data
    pdf = convert_file(client, data).content
    for hidden in (b"Verzonnen Camerafabriek", b"Verzonnen Fotograaf", b"verzonnen opmerking"):
        assert hidden not in pdf
    page = PdfReader(io.BytesIO(pdf)).pages[0]
    assert round(float(page.mediabox.height)) == 842 and round(float(page.mediabox.width)) == 631
    with pdfwork.LOCK:
        document = pdfwork.open_document(pdf, 5)
        image = pdfwork.render_page(document[0], 600)
        document.close()
    # The letter is dark at the top (the text) and empty at the bottom.
    assert image.convert("L").crop((40, 40, 560, 200)).getextrema()[0] < 80
    assert image.convert("L").crop((40, 500, 560, 780)).getextrema()[0] > 200


def test_a_pdf_passes_through_conversion_and_other_files_are_refused(client, sample, monkeypatch):
    assert convert_file(client, sample).content == sample
    png = saved(picture((400, 300)), "PNG")
    for data, status, code in [
        (b"GIF89a" + b"\x00" * 40, 415, "UNSUPPORTED_FORMAT"), (b"PK\x03\x04 verzonnen docx", 415, "UNSUPPORTED_FORMAT"),
        (b"\xff\xd8\xff" + b"geen echte foto" * 20, 415, "UNSUPPORTED_FORMAT"), (png[:200], 422, "UNREADABLE_DOCUMENT"), (b"   ", 422, "EMPTY_DOCUMENT"),
    ]:
        response = convert_file(client, data)
        assert (response.status_code, response.json()) == (status, {"code": code})
    assert convert_file(client, png, {"maxPages": 0}).status_code == 400
    monkeypatch.setattr(convert, "MAX_PIXELS", 100_000)
    response = convert_file(client, png)
    assert (response.status_code, response.json()) == (413, {"code": "PAGE_TOO_LARGE"})
    monkeypatch.setattr(service, "TOKEN", "verzonnen-token")
    assert convert_file(client, png).status_code == 401


def test_a_very_large_picture_is_stored_smaller(client, monkeypatch):
    monkeypatch.setattr(convert, "KEEP_PIXELS", 500_000)
    pdf = convert_file(client, saved(picture(), "PNG")).content
    image = PdfReader(io.BytesIO(pdf)).pages[0].images[0].image
    assert image.size[0] * image.size[1] <= 500_000 and abs(image.size[0] / image.size[1] - 1654 / 2339) < 0.01


@needs_ocr
def test_an_uploaded_picture_is_read_proposed_and_redacted(client):
    pdf = convert_file(client, saved(picture(), "JPEG", quality=85, dpi=(200, 200))).content
    body = post(client, "/analyze", pdf, {"ocr": "nld+eng"}).json()
    assert body["pages"][0]["ocr"] == "pagina"
    found = {finding["text"] for finding in body["findings"]}
    assert {"Sanne Verbeek", "Molenweg 14", "6211 AB", "06-12345678", "123456782"} <= found
    redactions = [{"page": f["page"], "rects": f["rects"], "label": "5.1.2.e"} for f in body["findings"]]
    response = post(client, "/redact", pdf, {"redactions": redactions, "ocr": "nld+eng"})
    assert response.status_code == 200
    text = page_texts(response.content)[0]
    assert "Gemeente Voorbeeldstad" in text
    for gone in ("Verbeek", "Molenweg", "12345678", "123456782"):
        assert gone not in text


# ---- Word documents -----------------------------------------------------------
needs_office = pytest.mark.skipif(not office.available() and not os.environ.get("ANONIMISEREN_REQUIRE_OFFICE"), reason="LibreOffice is not installed on this machine; CI installs it")
_W = (
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
    'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'
)
_RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def _run(text: str, properties: str = "") -> str:
    return f'<w:r><w:rPr>{properties}</w:rPr><w:t xml:space="preserve">{text}</w:t></w:r>'


def docx(body: str, comments: str = "", relations: str = "") -> bytes:
    """A small invented Word document, written by hand so that the tests need no extra package."""
    import zipfile
    types = (
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>'
    )
    package = f'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{_RELATIONSHIPS}/officeDocument" Target="word/document.xml"/></Relationships>'
    links = f'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{_RELATIONSHIPS}/comments" Target="comments.xml"/>{relations}</Relationships>'
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", types)
        archive.writestr("_rels/.rels", package)
        archive.writestr("word/document.xml", f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {_W}><w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>')
        archive.writestr("word/comments.xml", f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments {_W}>{comments}</w:comments>')
        archive.writestr("word/_rels/document.xml.rels", links)
    return output.getvalue()


def letter_docx() -> bytes:
    body = "".join([
        f"<w:p>{_run('Gemeente Voorbeeldstad')}</w:p>",
        f"<w:p>{_run('Aan: mevrouw Sanne Verbeek, Molenweg 14, 6211 AB Maastricht')}</w:p>",
        f"<w:p>{_run('U bereikt de behandelaar op 06-12345678. ')}{_run('VERBORGEN notitie over Karel Zichtloos', '<w:vanish/>')}</w:p>",
        '<w:p>' + _run("Vaste tekst. ")
        + '<w:del w:id="1" w:author="Verzonnen Auteur" w:date="2025-01-01T00:00:00Z"><w:r><w:delText xml:space="preserve">Geschrapt: Joris Doorhaling woont er niet meer. </w:delText></w:r></w:del>'
        + '<w:ins w:id="2" w:author="Verzonnen Auteur" w:date="2025-01-01T00:00:00Z">' + _run("Ingevoegd: Mila Toevoeging neemt het over.") + "</w:ins></w:p>",
        '<w:p><w:commentRangeStart w:id="0"/>' + _run("Tekst met een opmerking.") + '<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>',
    ])
    comment = '<w:comment w:id="0" w:author="Verzonnen Auteur" w:initials="VA"><w:p><w:r><w:t>Opmerking over Bram Kantlijn</w:t></w:r></w:p></w:comment>'
    return docx(body, comment)


def test_word_documents_are_recognised_on_their_content():
    import zipfile

    def archive(files: dict) -> bytes:
        output = io.BytesIO()
        with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as target:
            for name, content in files.items():
                target.writestr(name, content)
        return output.getvalue()

    ole = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 64
    assert office.recognise(letter_docx()) == "docx"
    assert office.recognise(archive({"mimetype": "application/vnd.oasis.opendocument.text", "content.xml": "<x/>"})) == "odt"
    assert office.recognise(ole + "WordDocument".encode("utf-16-le")) == "doc"
    assert office.recognise(b"{\\rtf1\\ansi Verzonnen tekst}") == "rtf"
    # An Outlook message, a spreadsheet, a presentation and an arbitrary zip are no Word documents.
    assert office.recognise(ole + "__substg1.0_0037001F".encode("utf-16-le")) is None
    assert office.recognise(archive({"xl/workbook.xml": "<x/>"})) is None
    assert office.recognise(archive({"mimetype": "application/vnd.oasis.opendocument.spreadsheet", "content.xml": "<x/>"})) is None
    assert office.recognise(archive({"willekeurig.txt": "x"})) is None
    assert office.recognise(b"PK\x03\x04 geen echt zipbestand") is None
    assert office.recognise(b"<html>") is None
    # A small file that unpacks to more than the limit is refused unopened.
    assert office.recognise(archive({"word/document.xml": "<x/>", "vulling.bin": b"\x00" * 2_000_000})) == "docx"
    limit, office.MAX_UNPACKED = office.MAX_UNPACKED, 1_000_000
    try:
        assert office.recognise(archive({"word/document.xml": "<x/>", "vulling.bin": b"\x00" * 2_000_000})) is None
    finally:
        office.MAX_UNPACKED = limit
    assert office.protected(ole + "EncryptedPackage".encode("utf-16-le")) and not office.protected(letter_docx())


def test_word_documents_are_refused_clearly_when_they_cannot_be_converted(client, monkeypatch):
    protected = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 64 + "EncryptedPackage".encode("utf-16-le")
    response = convert_file(client, protected)
    assert (response.status_code, response.json()) == (422, {"code": "ENCRYPTED_DOCUMENT"})
    monkeypatch.setattr(office, "program", lambda: None)
    response = convert_file(client, letter_docx())
    assert (response.status_code, response.json()) == (501, {"code": "CONVERTER_MISSING"})
    assert client.get("/health").json()["office"] is False


@needs_office
def test_a_word_document_becomes_a_pdf_that_shows_comments_and_tracked_changes(client):
    assert client.get("/health").json()["office"] is True
    response = convert_file(client, letter_docx())
    assert response.status_code == 200 and response.content.startswith(b"%PDF-"), response.content[:200]
    text = " ".join(" ".join(page_texts(response.content)).split())
    for visible in ("Sanne Verbeek", "06-12345678", "Joris Doorhaling", "Mila Toevoeging", "Bram Kantlijn"):
        assert visible in text
    assert "Karel Zichtloos" not in text and b"Zichtloos" not in response.content
    # The rest of the app treats it as any PDF: proposals with positions.
    found = {finding["text"] for finding in post(client, "/analyze", response.content).json()["findings"]}
    assert {"Sanne Verbeek", "Molenweg 14", "06-12345678"} <= found


@needs_office
def test_a_word_document_cannot_pull_in_files_of_the_server(client, tmp_path):
    secret = tmp_path / "geheim.png"
    Image.new("RGB", (40, 40), "red").save(secret)
    picture_xml = (
        '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="914400"/><wp:docPr id="1" name="p"/><a:graphic>'
        '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="p"/><pic:cNvPicPr/></pic:nvPicPr>'
        '<pic:blipFill><a:blip r:link="rId7"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
    )
    relation = f'<Relationship Id="rId7" Type="{_RELATIONSHIPS}/image" Target="file://{secret}" TargetMode="External"/>'
    pdf = convert_file(client, docx(f"<w:p>{_run('Zichtbare tekst')}</w:p>" + picture_xml, relations=relation)).content
    assert "Zichtbare tekst" in page_texts(pdf)[0]
    assert all(len(page.images) == 0 for page in PdfReader(io.BytesIO(pdf)).pages)


@needs_office
def test_rich_text_converts_and_a_conversion_that_takes_too_long_is_stopped(client, monkeypatch):
    response = convert_file(client, b"{\\rtf1\\ansi\\deff0 {\\fonttbl{\\f0 Arial;}}\\f0 Brief aan Sanne Verbeek, Molenweg 14.\\par}")
    assert response.status_code == 200, response.content[:200]
    assert "Sanne Verbeek" in page_texts(response.content)[0]
    response = convert_file(client, letter_docx(), {"maxPages": 1})
    assert response.status_code == 200, response.content[:200]
    monkeypatch.setattr(office, "TIMEOUT", 0.001)
    response = convert_file(client, letter_docx())
    assert (response.status_code, response.json()) == (422, {"code": "CONVERSION_FAILED"})


# ---- E-mail ---------------------------------------------------------------------
def message(text="Beste Maarten,\n\nIk heb mevrouw Verbeek gebeld op 06-12345678.\nZij woont aan de Molenweg 14, 6211 AB Maastricht.\n\nGroet,\nFatima El Amrani\n", **headers):
    """An invented e-mail."""
    from email.message import EmailMessage
    mail_message = EmailMessage()
    fields = {"From": "Fatima El Amrani <f.elamrani@voorbeeldstad.example>", "To": "Maarten de Wit <m.dewit@voorbeeld.example>", "Cc": "Pieter de Groot <p.degroot@voorbeeld.example>",
              "Date": "Mon, 12 May 2025 14:03:22 +0200", "Subject": "RE: Bezwaar Molenweg 14 – terugbelverzoek", **headers}
    for name, content in fields.items():
        if content:
            mail_message[name] = content
    mail_message.set_content(text)
    return mail_message


def test_a_saved_e_mail_is_recognised_on_its_header_lines():
    assert mail.recognise(message().as_bytes())
    assert mail.recognise(b"From a@voorbeeld.example Mon May 12 14:03:22 2025\nFrom: a@voorbeeld.example\nSubject: x\n\ntekst")
    assert mail.recognise(b"\xef\xbb\xbfReceived: from x\r\n by y\r\nMIME-Version: 1.0\r\n\r\n")
    for other in (b"Gewone tekst.\n\nFrom: a\nSubject: b", b"From: alleen een regel\n\ntekst", b"Naam: Jan\nAdres: Molenweg 14\n\n", b"<html>From: a\nSubject: b</html>", b"", b"%PDF-1.7"):
        assert not mail.recognise(other)


def test_an_e_mail_becomes_a_pdf_with_its_header_lines_and_text(client):
    response = convert_file(client, message().as_bytes())
    assert response.status_code == 200 and response.content.startswith(b"%PDF-")
    text = " ".join(page_texts(response.content)[0].split())
    for visible in ("RE: Bezwaar Molenweg 14 – terugbelverzoek", "Van: Fatima El Amrani <f.elamrani@voorbeeldstad.example>", "Aan: Maarten de Wit <m.dewit@voorbeeld.example>",
                    "Cc: Pieter de Groot <p.degroot@voorbeeld.example>", "Datum: 12-05-2025 14:03 (+02:00)", "Ik heb mevrouw Verbeek gebeld op 06-12345678.", "Fatima El Amrani"):
        assert visible in text
    assert "Bijlagen" not in text
    # The rest of the app treats it as any PDF: proposals with positions, also in the header lines.
    found = {finding["text"] for finding in post(client, "/analyze", response.content).json()["findings"]}
    assert {"f.elamrani@voorbeeldstad.example", "m.dewit@voorbeeld.example", "06-12345678", "Molenweg 14", "Fatima El Amrani"} <= found


def test_readable_attachments_follow_the_message_and_the_others_are_named(client, sample):
    inner = message("Geachte gemeente,\n\nIk maak bezwaar. Bel mij op 06-87654321.\n\nSanne Verbeek\n", From="Sanne Verbeek <s.verbeek@voorbeeld.example>", To="info@voorbeeldstad.example", Cc="", Subject="Mijn bezwaar")
    outer = message()
    outer.add_attachment(sample, maintype="application", subtype="pdf", filename="Dossier Molenweg.pdf")
    outer.add_attachment(saved(picture((800, 600)), "PNG"), maintype="image", subtype="png", filename="foto briefje.png")
    outer.add_attachment(saved(Image.new("RGB", (1, 1)), "PNG"), maintype="image", subtype="png", filename="pixel.png")
    outer.add_attachment(b"PK\x03\x04 verzonnen rekenblad", maintype="application", subtype="octet-stream", filename="begroting.xlsx")
    outer.add_attachment(b"", maintype="application", subtype="octet-stream", filename="leeg.bin")
    outer.add_attachment(inner, filename="Mijn bezwaar.eml")
    response = convert_file(client, outer.as_bytes())
    assert response.status_code == 200
    pages = [" ".join(text.split()) for text in page_texts(response.content)]
    sample_pages = len(page_texts(sample))
    assert len(pages) == 1 + (1 + sample_pages) + (1 + 1) + (1 + 1)
    for line in ("Dossier Molenweg.pdf (opgenomen als bijlage 1)", "foto briefje.png (opgenomen als bijlage 2)", "begroting.xlsx (niet opgenomen: dit bestandstype leest de app niet)",
                 "leeg.bin (niet opgenomen: leeg)", "Mijn bezwaar.eml (opgenomen als bijlage 3)"):
        assert line in pages[0]
    assert "pixel.png" not in pages[0]
    assert pages[1] == "Bijlage 1 van 3: Dossier Molenweg.pdf"
    assert pages[2 + sample_pages] == "Bijlage 2 van 3: foto briefje.png"
    assert pages[-2] == "Bijlage 3 van 3: Mijn bezwaar.eml"
    assert "Van: Sanne Verbeek <s.verbeek@voorbeeld.example>" in pages[-1] and "06-87654321" in pages[-1]
    # The page limit counts the attachments too.
    limited = convert_file(client, outer.as_bytes(), {"maxPages": 3})
    assert (limited.status_code, limited.json()) == (413, {"code": "TOO_MANY_PAGES"})


def test_an_html_message_keeps_its_text_and_link_addresses_and_fetches_nothing(client):
    from email.message import EmailMessage
    source = EmailMessage()
    source["From"] = "nieuwsbrief@voorbeeld.example"
    source["Subject"] = "Alleen HTML: één tèst Łódź"
    source.set_content(
        "<html><head><style>p{color:red}</style><title>verborgen titel</title></head><body><h1>Hallo Jan Jansen</h1>"
        "<p>Klik <a href='https://voorbeeld.example/afmelden?klant=4711'>hier</a> of mail <a href='mailto:Karin.Smit@voorbeeld.example?subject=x'>Karin Smit</a>.</p>"
        "<table><tr><td>Ahmed Yilmaz</td><td>06-11223344</td></tr></table><script>verborgen script</script>"
        "<img src='https://tracker.voorbeeld.example/p.gif' alt='logo'>&copy; 2025 &amp; verder</body></html>", subtype="html")
    pdf = convert_file(client, source.as_bytes()).content
    text = " ".join(page_texts(pdf)[0].split())
    for visible in ("Alleen HTML: één tèst Łódź", "Hallo Jan Jansen", "Klik hier (https://voorbeeld.example/afmelden?klant=4711)", "Karin Smit (Karin.Smit@voorbeeld.example)", "Ahmed Yilmaz 06-11223344", "[afbeelding: logo]", "© 2025 & verder"):
        assert visible in text
    for hidden in ("verborgen", "color:red", "tracker", "<p>"):
        assert hidden not in text
    assert all(len(page.images) == 0 for page in PdfReader(io.BytesIO(pdf)).pages)


def test_long_and_awkward_messages_still_convert(client):
    long = message(("Een regel over Sanne Verbeek die doorloopt tot voorbij de kantlijn van de pagina, en nog verder.\n" * 300 + "\n") * 2 + "Z" * 4000 + "\n")
    assert len(page_texts(convert_file(client, long.as_bytes()).content)) > 5
    empty = convert_file(client, b"From: a@voorbeeld.example\r\nSubject: Leeg\r\n\r\n")
    assert "(Dit bericht heeft geen tekst.)" in page_texts(empty.content)[0]
    odd = message("Tekst met <haakjes> & tekens\x00\x07 en\ttabs", Subject="")
    # A date the mail program wrote in its own way is shown as it was written.
    text = page_texts(convert_file(client, odd.as_bytes().replace(b"Mon, 12 May 2025 14:03:22 +0200", b"geen datum")).content)[0]
    assert "(geen onderwerp)" in text and "<haakjes> & tekens en" in text and "geen datum" in text
    # A third e-mail inside an e-mail inside an e-mail is named, not unpacked.
    deepest = message("Diepste bericht van Joris Bakker.", Subject="Niveau 4")
    for level in (3, 2, 1):
        wrapper = message(f"Bericht op niveau {level}.", Subject=f"Niveau {level}")
        wrapper.add_attachment(deepest, filename=f"niveau-{level + 1}.eml")
        deepest = wrapper
    texts = " ".join(" ".join(page_texts(convert_file(client, deepest.as_bytes()).content)).split())
    assert "Bericht op niveau 3." in texts and "Diepste bericht" not in texts
    assert "niveau-4.eml (niet opgenomen: e-mail in een e-mail in een e-mail: sla die apart op)" in texts


# ---- Outlook messages -------------------------------------------------------------
def outlook(**options) -> bytes:
    """An invented message as Outlook saves it."""
    import datetime
    fields = {
        "subject": "RE: Bezwaar Molenweg 14", "body": "Beste Maarten,\r\n\r\nIk heb mevrouw Verbeek gebeld op 06-12345678.\r\n\r\nFatima El Amrani",
        "sender": ("Fatima El Amrani", "f.elamrani@voorbeeldstad.example"), "sent": datetime.datetime(2025, 5, 12, 12, 3, tzinfo=datetime.timezone.utc),
        "recipients": [(1, "Maarten de Wit", "m.dewit@voorbeeld.example"), (2, "Pieter de Groot", "p.degroot@voorbeeld.example"), (3, "Karin Smit", "k.smit@voorbeeld.example")], **options,
    }
    return make_msg.build(**fields)


def test_an_outlook_message_is_told_apart_from_other_office_files():
    assert msg.recognise(outlook())
    ole = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 64
    assert not msg.recognise(ole + "WordDocument".encode("utf-16-le") + "__substg1.0_".encode("utf-16-le"))
    assert not msg.recognise(ole + "Workbook".encode("utf-16-le"))
    assert not msg.recognise(letter_docx()) and not msg.recognise(message().as_bytes())
    assert office.recognise(outlook()) is None


def test_an_outlook_message_becomes_a_pdf_with_every_recipient_and_the_dutch_time(client):
    response = convert_file(client, outlook())
    assert response.status_code == 200, response.content[:200]
    text = " ".join(page_texts(response.content)[0].split())
    for visible in ("RE: Bezwaar Molenweg 14", "Van: Fatima El Amrani <f.elamrani@voorbeeldstad.example>", "Aan: Maarten de Wit <m.dewit@voorbeeld.example>", "Cc: Pieter de Groot <p.degroot@voorbeeld.example>",
                    "Bcc: Karin Smit <k.smit@voorbeeld.example>", "Datum: 12-05-2025 14:03 (Nederlandse tijd)", "Ik heb mevrouw Verbeek gebeld op 06-12345678."):
        assert visible in text
    found = {finding["text"] for finding in post(client, "/analyze", response.content).json()["findings"]}
    assert {"k.smit@voorbeeld.example", "06-12345678", "Fatima El Amrani"} <= found


def test_attachments_of_an_outlook_message_follow_it_including_a_forwarded_message(client, sample):
    inner = make_msg.message(subject="Mijn bezwaar", body="Geachte gemeente,\r\n\r\nBel mij op 06-87654321.\r\n\r\nSanne Verbeek", sender=("Sanne Verbeek", "s.verbeek@voorbeeld.example"), top=False)
    data = outlook(attachments=[("Dossier Molenweg.pdf", sample), ("begroting.xlsx", b"PK\x03\x04 verzonnen rekenblad"), ("Mijn bezwaar.msg", inner), ("groot.bin", b"x" * 9000)])
    pages = [" ".join(text.split()) for text in page_texts(convert_file(client, data).content)]
    assert len(pages) == 1 + 1 + len(page_texts(sample)) + 1 + 1
    for line in ("Dossier Molenweg.pdf (opgenomen als bijlage 1)", "begroting.xlsx (niet opgenomen: dit bestandstype leest de app niet)", "Mijn bezwaar.msg (opgenomen als bijlage 2)", "groot.bin (niet opgenomen"):
        assert line in pages[0]
    assert pages[-2] == "Bijlage 2 van 2: Mijn bezwaar.msg"
    assert "Van: Sanne Verbeek <s.verbeek@voorbeeld.example>" in pages[-1] and "06-87654321" in pages[-1]
    # An Outlook message attached to a saved e-mail is unpacked too.
    wrapper = message()
    wrapper.add_attachment(outlook(), maintype="application", subtype="vnd.ms-outlook", filename="doorgestuurd.msg")
    texts = " ".join(" ".join(page_texts(convert_file(client, wrapper.as_bytes()).content)).split())
    assert "doorgestuurd.msg (opgenomen als bijlage 1)" in texts and "Bcc: Karin Smit <k.smit@voorbeeld.example>" in texts


def test_an_outlook_message_without_plain_text_is_read_from_its_html_or_formatted_text(client):
    page = "<html><body><p>Beste Jan Jansen, mail <a href='mailto:k.smit@voorbeeld.example'>Karin</a>. Café Łódź.</p><script>verborgen</script></body></html>".encode("utf-8")
    text = " ".join(page_texts(convert_file(client, outlook(body="", html=page)).content)[0].split())
    assert "Beste Jan Jansen, mail Karin (k.smit@voorbeeld.example). Café Łódź." in text and "verborgen" not in text
    formatted = rb"{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0 Arial;}}{\*\generator Verzonnen;}\pard\f0 Beste Sanne Verbeek,\par Caf\'e9 \u321?\'f3d\u378? \{tussen accolades\}\par Bel 06-12345678.\par}"
    text = " ".join(page_texts(convert_file(client, outlook(body="", rtf=formatted)).content)[0].split())
    assert "Beste Sanne Verbeek, Café Łódź {tussen accolades} Bel 06-12345678." in text and "Arial" not in text and "Verzonnen;" not in text
    wrapped = (
        rb"{\rtf1\ansi\ansicpg1252\fromhtml1 \deff0{\fonttbl{\f0\fswiss Arial;}}{\*\htmltag19 <html>}{\*\htmltag241 <style>p{color:red}</style>}{\*\htmltag50 <body>}{\*\htmltag64 <p>}"
        rb"\htmlrtf {\htmlrtf0 Beste Jan Jansen, mail {\*\htmltag84 <a href=\"mailto:k.smit@voorbeeld.example\">}\htmlrtf {\field{\*\fldinst{HYPERLINK \"mailto:k.smit@voorbeeld.example\"}}{\fldrslt\cf1\ul \htmlrtf0 Karin"
        rb"{\*\htmltag92 </a>}\htmlrtf }\htmlrtf0 \htmlrtf }\htmlrtf0 .{\*\htmltag72 </p>}\htmlrtf\par}\htmlrtf0 {\*\htmltag58 </body>}{\*\htmltag27 </html>}}"
    )
    text = " ".join(page_texts(convert_file(client, outlook(body="", rtf=wrapped)).content)[0].split())
    assert "Beste Jan Jansen, mail Karin (k.smit@voorbeeld.example)." in text and "color:red" not in text and "HYPERLINK" not in text
    empty = " ".join(page_texts(convert_file(client, outlook(body="")).content)[0].split())
    assert "(Dit bericht heeft geen tekst.)" in empty


def test_formatted_text_from_outlook_is_unpacked_as_the_specification_shows():
    # The example from Microsoft's description of the compression (MS-OXRTFCP).
    packed = bytes.fromhex("2d0000002b0000004c5a4675f1c5c7a703000a007263706731323542320af32068656c090020627705b06c647d0a800fa0")
    assert msg._rtf_unpacked(packed) == b"{\\rtf1\\ansi\\ansicpg1252\\pard hello world}\r\n"
    assert msg.rtf_text(msg._rtf_unpacked(packed)) == "hello world"
    assert msg._rtf_unpacked(b"kort") == b"" and msg._rtf_unpacked(b"\x00" * 40) == b""


def test_a_damaged_outlook_message_is_refused(client):
    data = outlook()
    response = convert_file(client, data[:700])
    assert response.status_code in (415, 422) and response.json()["code"] in ("UNSUPPORTED_FORMAT", "UNREADABLE_DOCUMENT")
    scrambled = data[:512] + b"\xff" * 512 + data[1024:]
    response = convert_file(client, scrambled)
    assert (response.status_code, response.json()) == (422, {"code": "UNREADABLE_DOCUMENT"})


def form_pdf(fields=True, link=False) -> bytes:
    buffer = io.BytesIO()
    sheet = canvas.Canvas(buffer, pagesize=A4)
    sheet.setFont("Helvetica", 11)
    sheet.drawString(72, 780, "Aanvraagformulier (voorbeeld)")
    if fields:
        sheet.acroForm.textfield(name="naam", value="Hakan Yilmaz", x=72, y=700, width=250, height=20, forceBorder=True)
        sheet.acroForm.textfield(name="bsn", value="BSN 111222333", x=72, y=660, width=250, height=20, forceBorder=True)
    if link:
        sheet.linkURL("https://voorbeeld.example/", (72, 600, 200, 615))
    sheet.showPage()
    sheet.drawString(72, 780, "Tweede pagina zonder velden.")
    sheet.save()
    return buffer.getvalue()


def test_filled_in_form_fields_become_page_content_that_is_found_and_redacted(client):
    source = form_pdf()
    # What is typed in a field is not page text: without this step it is neither proposed nor in the result.
    assert "Yilmaz" not in page_texts(source)[0]
    response = convert_file(client, source)
    assert (response.status_code, response.headers["x-flattened-pages"]) == (200, "1")
    prepared = response.content
    assert "Hakan Yilmaz" in page_texts(prepared)[0] and len(page_texts(prepared)) == 2
    found = {(hit["kind"], hit["text"]): hit for hit in post(client, "/analyze", prepared).json()["findings"]}
    assert {("naam", "Hakan Yilmaz"), ("bsn", "111222333")} <= set(found)
    redactions = [{"page": hit["page"], "rects": hit["rects"], "label": "5.1.2.e"} for hit in found.values()]
    result = post(client, "/redact", prepared, {"redactions": redactions})
    assert result.status_code == 200
    text = " ".join(page.extract_text() or "" for page in PdfReader(io.BytesIO(result.content)).pages)
    assert "Yilmaz" not in text and "111222333" not in text and "Aanvraagformulier" in text
    assert "/AcroForm" not in PdfReader(io.BytesIO(result.content)).trailer["/Root"]
    # Preparing twice changes nothing more.
    again = convert_file(client, prepared)
    assert again.headers["x-flattened-pages"] == "0" and again.content == prepared


def test_a_pdf_with_only_links_is_left_as_it_is(client):
    source = form_pdf(fields=False, link=True)
    response = convert_file(client, source)
    assert response.headers["x-flattened-pages"] == "0" and response.content == source


def test_the_copy_for_a_second_reader_keeps_all_text_and_says_what_it_is(client, sample):
    found = post(client, "/analyze", sample).json()["findings"]
    marks = [{"page": hit["page"], "rects": hit["rects"], "label": "5.1.2.e" if index % 2 else "open", "state": "lakken" if index % 2 else "open"} for index, hit in enumerate(found)]
    response = post(client, "/review", sample, {"marks": marks})
    assert response.status_code == 200
    reader = PdfReader(io.BytesIO(response.content))
    assert len(reader.pages) == len(page_texts(sample))
    # Nothing is removed: the marked passages are still there to read and to search.
    text = " ".join(page.extract_text() or "" for page in reader.pages)
    assert all(hit["text"].split()[0] in text for hit in found[:6])
    assert reader.metadata["/Title"] == pdfwork.REVIEW_NOTICE and "/Author" not in reader.metadata
    # Every page is an image with the warning painted in, not the original page.
    assert all("/XObject" in page["/Resources"] for page in reader.pages)
    for spec in ({"marks": [{"page": 0, "rects": [[0.1, 0.1, 0.2, 0.02]], "state": "weg"}]}, {"marks": [{"page": 99, "rects": [[0.1, 0.1, 0.2, 0.02]], "state": "open"}]}, {"marks": "geen lijst"}, {"marks": [], "dpi": 50}):
        assert post(client, "/review", sample, spec).status_code == 400


def test_a_redacted_page_of_plain_text_is_stored_in_sixteen_greys_and_reads_the_same(client):
    buffer = io.BytesIO()
    sheet = canvas.Canvas(buffer, pagesize=A4)
    sheet.setFont("Helvetica", 11)
    for line in range(30):
        sheet.drawString(72, 780 - line * 22, f"Regel {line}: gesproken met Sanne Verbeek over het bezwaar tegen de vergunning.")
    sheet.save()
    source = buffer.getvalue()
    found = [hit for hit in post(client, "/analyze", source).json()["findings"] if hit["kind"] == "naam"]
    assert len(found) == 30
    redactions = [{"page": 0, "rects": hit["rects"], "label": "5.1.2.e"} for hit in found]
    result = post(client, "/redact", source, {"redactions": redactions}).content
    page = PdfReader(io.BytesIO(result)).pages[0]
    picture = next(iter(page["/Resources"]["/XObject"].values())).get_object()
    assert picture["/BitsPerComponent"] == 4 and picture["/ColorSpace"] == "/DeviceGray"
    assert "Verbeek" not in page.extract_text() and "vergunning" in page.extract_text()
    # What a reader sees is the original page with bars: light where it was light, dark where it was dark.
    with pdfwork.LOCK:
        before = pdfwork.render_page(pdfwork.open_document(source, 10)[0], 800).convert("L")
        after = pdfwork.render_page(pdfwork.open_document(result, 10)[0], 800).convert("L")
    x, y, w, h = found[0]["rects"][0]
    bar = after.crop((int((x + w * 0.1) * 800), int((y + h * 0.3) * after.size[1]), int((x + w * 0.9) * 800), int((y + h * 0.7) * after.size[1])))
    assert max(bar.resize((1, 1)).tobytes()) < 90
    strip = (0, int(after.size[1] * 0.9), 800, after.size[1])
    assert min(after.crop(strip).tobytes()) > 235 and min(before.crop(strip).tobytes()) > 235
    # The stored picture itself is the page in sixteen shades: nowhere more than one step from the original.
    width = int(picture["/Width"])
    with pdfwork.LOCK:
        exact = pdfwork.render_page(pdfwork.open_document(source, 10)[0], width).convert("L")
        stored = pdfwork.render_page(pdfwork.open_document(result, 10)[0], width).convert("L")
    assert stored.size == exact.size
    left = (int(0.12 * width), int(0.05 * stored.size[1]), int(0.22 * width), int(0.6 * stored.size[1]))
    steps = sorted(abs(a - b) for a, b in zip(exact.crop(left).tobytes(), stored.crop(left).tobytes()))
    assert steps[-1] <= 9, (steps[-1], sum(steps) / len(steps))
    # A page with a picture keeps all its shades.
    photo = saved(picture_page := Image.effect_noise((600, 400), 60), "PNG")
    mixed = io.BytesIO()
    sheet = canvas.Canvas(mixed, pagesize=A4)
    from reportlab.lib.utils import ImageReader
    sheet.drawImage(ImageReader(io.BytesIO(photo)), 72, 300, width=400, height=260)
    sheet.drawString(72, 780, "Foto bij de melding van Sanne Verbeek.")
    sheet.save()
    hit = next(hit for hit in post(client, "/analyze", mixed.getvalue()).json()["findings"] if hit["kind"] == "naam")
    kept = PdfReader(io.BytesIO(post(client, "/redact", mixed.getvalue(), {"redactions": [{"page": 0, "rects": hit["rects"], "label": "5.1.2.e"}]}).content)).pages[0]
    assert next(iter(kept["/Resources"]["/XObject"].values())).get_object()["/BitsPerComponent"] == 8


def test_detect_text_for_the_chat(client):
    """Persoonsgegevens verbergen in de chat: dezelfde regels op een losse tekst,
    met plaatsen zoals JavaScript ze telt (UTF-16)."""
    text = "🙂 Schrijf een brief aan de heer J. Jansen, Dorpsstraat 1, bereikbaar op jjansen@example.com."
    response = client.post("/detect-text", json={"text": text})
    assert response.status_code == 200
    hits = response.json()["hits"]
    # De emoji telt in JavaScript als twee eenheden; zonder emoji is dat niet anders dan de gewone plek.
    utf16 = text.encode("utf-16-le")
    found = {hit["kind"]: utf16[hit["start"] * 2:hit["end"] * 2].decode("utf-16-le") for hit in hits}
    assert found["email"] == "jjansen@example.com"
    assert "Jansen" in found["naam"]
    assert client.post("/detect-text", json={"text": 5}).status_code == 400
    assert client.post("/detect-text", content=b"geen json", headers={"content-type": "application/json"}).status_code == 400
    too_long = client.post("/detect-text", json={"text": "a" * (service.MAX_TEXT + 1)})
    assert too_long.status_code == 413 and too_long.json() == {"code": "TEXT_TOO_LONG"}
    assert service._utf16("a🙂b", 2) == 3


def test_detect_text_reads_a_long_message_in_pieces(client):
    """Long runs of one character cost time per piece, not for the whole message."""
    import time
    line = "Bel de heer J. Jansen via jjansen@example.com.\n"
    text = line * 200 + "+" * 30_000
    started = time.monotonic()
    response = client.post("/detect-text", json={"text": text})
    assert response.status_code == 200
    assert time.monotonic() - started < 15
    emails = [hit for hit in response.json()["hits"] if hit["kind"] == "email"]
    assert len(emails) == 200 and all(text[hit["start"]:hit["end"]] == "jjansen@example.com" for hit in emails)
    pieces = list(service._chunks(text))
    assert "".join(piece for _, piece in pieces) == text
    assert all(len(piece) <= service.CHUNK for _, piece in pieces)


@pytest.mark.parametrize("text", [" " * 50_000, "0" * 50_000, "+" * 50_000, "\t" * 50_000, "bsn" + " " * 50_000, "kenteken" + " " * 50_000, "a@" * 25_000])
def test_detection_stays_fast_on_long_runs(text, monkeypatch):
    """Long runs of one character once made some of our own patterns quadratically slow.

    Deduce is left out here: its tokenizer slows down on one very long run by itself, and that is why /detect-text
    reads a message in pieces of a few thousand characters. This test is about the patterns in detect.py.
    """
    import time
    monkeypatch.setattr(detect, "_deduce_hits", lambda text: [])
    started = time.monotonic()
    detect.detect(text)
    assert time.monotonic() - started < 5
