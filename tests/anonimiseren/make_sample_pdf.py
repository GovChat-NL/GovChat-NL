"""Synthetic sample document for the Anonimiseren app: an e-mail, an internal
memo and a letter, three pages. Every name, number and address is invented.

    python tests/anonimiseren/make_sample_pdf.py voorbeeld.pdf
"""
import sys

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

PAGES = [
    ("E-mail", [
        ("b", "Van: Sanne Verbeek <s.verbeek@gemeente-voorbeeld.example>"),
        ("b", "Aan: Hakan Yilmaz; Postbus Vergunningen"),
        ("b", "Datum: 12 maart 2026 09:14"),
        ("b", "Onderwerp: Aanvraag omgevingsvergunning Molenweg 14"),
        ("", ""),
        ("", "Hoi Hakan,"),
        ("", ""),
        ("", "Gisteren belde de heer P.J. van der Linden over zijn aanvraag voor de uitbouw aan de"),
        ("", "Molenweg 14, 5911 AB Venlo. Hij is bereikbaar op 06-12345678 of via"),
        ("", "pj.vanderlinden@voorbeeld.example. Zijn buurvrouw, mevrouw Fatima El Amrani, heeft"),
        ("", "een zienswijze ingediend. Zij schrijft dat zij door haar reuma slecht ter been is en"),
        ("", "daarom vrije doorgang naar haar achterdeur nodig heeft."),
        ("", ""),
        ("", "De leges zijn betaald vanaf rekening NL91 ABNA 0417 1643 00. Bij de aanvraag zat een"),
        ("", "kopie van zijn identiteitsbewijs met BSN 111222333; die heb ik niet in het dossier gezet."),
        ("", ""),
        ("", "Gedeputeerde Maarten de Wit heeft gevraagd om vóór vrijdag een terugkoppeling."),
        ("", ""),
        ("", "Groet,"),
        ("", "Sanne"),
    ]),
    ("Memo", [
        ("h", "Interne notitie: beoordeling aanvraag Molenweg 14"),
        ("", "Opgesteld door: Hakan Yilmaz, team Vergunningen"),
        ("", "Datum: 16 maart 2026"),
        ("", ""),
        ("b", "Feiten"),
        ("", "De aanvraag is op 3 maart 2026 ontvangen en is volledig. De uitbouw is 3,5 meter diep"),
        ("", "en past binnen het bestemmingsplan Buitengebied 2019."),
        ("", ""),
        ("b", "Mijn inschatting"),
        ("", "Ik vind dat we deze aanvraag moeten weigeren zolang de buurvrouw niet gehoord is. Naar"),
        ("", "mijn mening onderschat de aanvrager de overlast voor de omgeving."),
        ("", ""),
        ("b", "Offerte aannemer"),
        ("", "Bouwbedrijf Peeters rekent een uurtarief van 58 euro en een marge van 12 procent. Deze"),
        ("", "offerte is ons vertrouwelijk toegestuurd."),
        ("", ""),
        ("", "Overleg gehad met Sanne Verbeek en met Hakan Yilmaz van de Omgevingsdienst."),
    ]),
    ("Brief", [
        ("", "De heer P.J. van der Linden"),
        ("", "Molenweg 14"),
        ("", "5911 AB Venlo"),
        ("", ""),
        ("", "Venlo, 24 maart 2026"),
        ("b", "Betreft: uw aanvraag omgevingsvergunning"),
        ("", ""),
        ("", "Geachte heer Van der Linden,"),
        ("", ""),
        ("", "Op 3 maart 2026 ontvingen wij uw aanvraag voor een uitbouw aan uw woning. Wij hebben"),
        ("", "besloten de beslistermijn met zes weken te verlengen. U kunt de werkzaamheden in deze"),
        ("", "periode nog niet starten. Uw auto met kenteken GH-123-K mag tijdens de schouw op de"),
        ("", "oprit blijven staan."),
        ("", ""),
        ("", "Heeft u vragen? Neem dan contact op met het team Vergunningen via 14 077."),
        ("", ""),
        ("", "Met vriendelijke groet,"),
        ("", "namens burgemeester en wethouders,"),
        ("", ""),
        ("", "Sanne Verbeek"),
        ("", "teamleider Vergunningen"),
    ]),
]


def build(target):
    sheet = canvas.Canvas(target, pagesize=A4)
    sheet.setAuthor("S. Verbeek")
    sheet.setTitle("Dossier Molenweg 14 (concept)")
    for label, lines in PAGES:
        y = A4[1] - 30 * mm
        sheet.setFont("Helvetica", 8)
        sheet.setFillGray(0.45)
        sheet.drawRightString(A4[0] - 25 * mm, A4[1] - 15 * mm, f"Voorbeelddocument (verzonnen gegevens) - {label}")
        sheet.setFillGray(0)
        for style, line in lines:
            sheet.setFont("Helvetica-Bold" if style else "Helvetica", 14 if style == "h" else 11)
            sheet.drawString(25 * mm, y, line)
            y -= 9 * mm if style == "h" else 6.2 * mm
        sheet.showPage()
    sheet.save()


if __name__ == "__main__":
    build(sys.argv[1] if len(sys.argv) > 1 else "voorbeeld.pdf")
