# Detectieservice van Anonimiseren

Interne service achter de app Anonimiseren. De service leest een PDF, maakt van een
afbeelding, Word-document of e-mail eerst een PDF, stelt voor
welke gegevens gelakt kunnen worden, levert de pagina's als afbeelding en bouwt
de gelakte PDF. De service bewaart niets, heeft geen uitgaande verbindingen nodig
en is alleen bereikbaar voor de beheercontainer. Uitleg voor beheerders staat in
[docs/anonimiseren.md](../../docs/anonimiseren.md).

| Onderdeel | Gebruikt | Licentie |
|---|---|---|
| Herkenning van namen, adressen, telefoonnummers, e-mailadressen en BSN | [Deduce](https://github.com/vmenger/deduce) | LGPL-3.0-or-later |
| Tekstposities en pagina's tekenen | [pypdfium2](https://github.com/pypdfium2-team/pypdfium2) (PDFium) | Apache-2.0 of BSD-3-Clause |
| Tekstherkenning op scans en afbeeldingen | [Tesseract](https://github.com/tesseract-ocr/tesseract) (systeempakket, talen via build-arg `OCR_LANGUAGES`) | Apache-2.0 |
| Word-documenten omzetten naar PDF | [LibreOffice](https://www.libreoffice.org/) Writer (systeempakket, weglaten met build-arg `OFFICE_DOCUMENTS=false`) | MPL-2.0 |
| Outlook-berichten (`.msg`) openen | [olefile](https://github.com/decalage2/olefile) | BSD-2-Clause |
| Gelakte PDF opbouwen | [ReportLab](https://www.reportlab.com/opensource/), [pypdf](https://github.com/py-pdf/pypdf), [Pillow](https://python-pillow.org/) | BSD, BSD, MIT-CMU |
| Eindcontrole op elk gelakt bestand (`audit.py`) | eigen code, met pypdfium2, pypdf, Pillow en Tesseract | zie hierboven |

Voor de chat ([persoonsgegevens verbergen](../../docs/persoonsgegevens-verbergen.md))
heeft de service ook `POST /detect-text`: JSON `{"text": "..."}` (hooguit 50.000
tekens) en terug `{"hits": [{"start", "end", "kind"}]}`, met plaatsen in UTF-16-eenheden
zoals de browser ze telt. Dezelfde regels als voor documenten; de tekst wordt in stukken van hooguit 4.000 tekens gelezen (zoals een pagina) en niet bewaard.

Tests draaien zonder draaiende stack:

```sh
pip install -r services/anonimiseren/requirements-test.txt
pytest tests/anonimiseren
```
