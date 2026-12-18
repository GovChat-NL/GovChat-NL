# Alt-teksten

Stelt per afbeelding een alt-tekst voor, ook in Word en PDF; de gebruiker keurt elk voorstel goed en zet de teksten terug in het document.

Versie 1.0.0, werkt met GovChat-NL >=27.03.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

## Use case

**Voor wie.** Medewerkers die afbeeldingen publiceren of in documenten zetten, zoals webredacteuren, communicatieadviseurs en opstellers van rapporten, en die moeten voldoen aan de toegankelijkheidseisen.

**Wat het doet.** De app zoekt de afbeeldingen in losse bestanden, een Word-document of een PDF, laat een model per afbeelding een korte alt-tekst voorstellen (en bij grafieken en schema's een lange beschrijving), en zet de goedgekeurde teksten terug in het Word-document of de getagde PDF.

**Stappen.**

1. Open Apps → Alt-teksten en kies waar de afbeeldingen komen te staan.
2. Upload afbeeldingen, een Word-document of een PDF.
3. Lees elk voorstel na, pas het aan of markeer de afbeelding als decoratief, en keur het goed.
4. Download het document met de teksten erin, of de lijst met teksten.

**Wanneer werkt het goed.** Elke afbeelding heeft een goedgekeurde tekst of is decoratief, het gedownloade document opent zonder fouten en de toegankelijkheidscontrole van Word of een PDF-lezer vindt geen afbeeldingen zonder alt-tekst meer.

## Waar gaat de data heen

Een verkleinde kopie van elke afbeelding gaat via LiteLLM naar het ingestelde model (`ALT_TEKSTEN_MODEL`, standaard `govchat-default`), met de gekozen plek, het onderwerp en de tekst rond de afbeelding. Geen n8n en geen andere externe diensten. Het bestand en de voorstellen blijven op de server voor het eigen account, standaard 7 dagen.

## Check op privacy, beveiliging en de AI Act

Korte antwoorden, zodat elke organisatie zelf kan besluiten. Dit vervangt geen DPIA.

### Privacy

- **Verwerkt het persoonsgegevens?** Ja, als er herkenbare personen op de afbeeldingen staan of namen in het document. Draait het model buiten de eigen omgeving, dan waarschuwt de app om zulke afbeeldingen niet te uploaden.
- **Waar staat de data?** In de datamap van GovChat Admin, per account. Logboeken van de modelaanbieder regelt de beheerder.

### Beveiliging

- **Kan een afbeelding het model sturen?** Tekst in een afbeelding of document wordt als gegevens behandeld, niet als opdracht. Het antwoord van het model moet een vaste vorm hebben, en de gebruiker keurt elke tekst zelf goed.
- **Wie ziet de uploads?** Alleen de gebruiker zelf.

### AI Act

- **Welke risicoklasse?** Geen hoog risico: schrijfhulp zonder besluiten over personen.
- **Transparantie?** Elk voorstel staat als voorstel in beeld en de app meldt dat het door AI is gemaakt.

## Toets

Antwoorden op de [toetsvragen](../../docs/toetsvragen.md), met hetzelfde nummer. Ze helpen bij de toets door de FG, de CISO en de AI-officer, maar vervangen die niet.

### Wat het doet

1. Medewerkers die afbeeldingen publiceren of in documenten zetten. Ze kiezen de plek, uploaden afbeeldingen, een Word-document of een PDF, beoordelen elk voorstel en downloaden het resultaat.
2. Als elke afbeelding een goedgekeurde tekst heeft of decoratief is. Pas dan kan de gebruiker het document downloaden; de app controleert dat. De app waarschuwt bij te lange teksten en bij teksten die alleen een bestandsnaam zijn.
3. De app verdwijnt uit het menu en `/api/alt-teksten` geeft 404. Er draait geen eigen workflow of container. Bewaarde uploads blijven tot hun bewaartermijn staan.

### Gegevens (FG)

4. Afbeeldingen en documenten die de gebruiker uploadt. Daar kunnen persoonsgegevens in staan, zoals herkenbare personen of namen in de tekst, en soms bijzondere persoonsgegevens (bijvoorbeeld een foto waaruit gezondheid blijkt).
5. Via LiteLLM naar het model uit `ALT_TEKSTEN_MODEL`: een verkleinde kopie van elke afbeelding met de tekst eromheen. Geen andere externe diensten.
6. Het geüploade bestand, verkleinde afbeeldingen en voorstellen, per account in de datamap van GovChat Admin, standaard 7 dagen (`ALT_TEKSTEN_RETENTION_DAYS`). In te stellen via `.env` of GovChat Admin → Alt-teksten.
7. Alleen de gebruiker zelf; het beheerpaneel toont alleen aantallen. De bestanden staan onversleuteld op het volume van de adminservice.
8. Het logboek van de adminservice bevat geen afbeeldingen of teksten, alleen foutcodes. Logboeken van de modelaanbieder regelt de organisatie in het contract.
9. Ja, in de lijst *Mijn uploads*. Bij een AVG-verzoek telt de app mee.

### Beveiliging (CISO)

10. Geen extra container of workflow; de app draait in GovChat Admin. Bestanden worden in een apart proces met een geheugengrens gelezen. Verkeer naar buiten alleen via LiteLLM.
11. Geen eigen geheimen; de LiteLLM-sleutel staat in `.env` (`ALT_TEKSTEN_LITELLM_API_KEY` of `LITELLM_API_KEY`).
12. Uit de sessie van LibreChat, gecontroleerd door de adminservice; nooit uit wat het model invult.
13. Ja. Het model krijgt de regel dat tekst in de afbeelding en eromheen gegevens zijn, en moet antwoorden in een vaste vorm. De gebruiker keurt elke tekst zelf goed.
14. Er komt geen image bij. De nieuwe bibliotheek pdf-lib staat vast op versie 1.17.1.
15. Ja, met [toegang tot apps](../../docs/toegang-tot-apps.md).

### AI-verordening (AI-officer)

16. Het model in LiteLLM uit `ALT_TEKSTEN_MODEL`; de organisatie kiest zelf. Het moet afbeeldingen kunnen lezen.
17. Nee. Het is een schrijfhulp zonder besluiten over personen.
18. Elk voorstel staat als voorstel in beeld, de app meldt dat het door AI is gemaakt, en de gebruiker keurt elke tekst goed voordat hij in het document komt.
19. Nee, ze ondersteunt alleen de medewerker.
20. In de app (bij elk voorstel en in de hulp), in de handleiding en in [docs/alt-teksten.md](../../docs/alt-teksten.md).

## Beheer

**Functioneel beheerder.** Model, schrijfwijzer, toegestane bestanden, limieten en bewaartermijn in GovChat Admin → Alt-teksten. Zie docs/alt-teksten.md.

**Technisch beheerder.** Profiel `govchat-admin`. Geen n8n nodig. Een model in LiteLLM dat afbeeldingen kan lezen.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/alt-teksten/testgegevens/README.md` beschrijft de Word- en PDF-voorbeelden die `tests/alt-teksten/fixtures.js` maakt.

Tests van de functionaliteit zelf: `tests/alt-teksten/core.test.js`, `tests/alt-teksten/documents.test.js`, `tests/alt-teksten/service.test.js`, `tests/alt-teksten/routes.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
