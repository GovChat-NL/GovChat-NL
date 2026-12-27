# Externe koppelingen: overzicht

> Zoek je per bron wat medewerkers kunnen vragen en wat niet? Zie [bronnen: wat kan de assistent ermee, en wat niet](bronnen-en-voorbeeldvragen.md). Dat overzicht bevat alle achttien bronnen.

GovChat kan zes openbare bronnen van de overheid en de EU raadplegen. Elke bron is een eigen hulpmiddel (tool)
van de assistent. Dit document is voor beheerders: wat er is, wat het vraagt en hoe je het aanzet. De details
per bron staan in een eigen document.

| Tool | Bron | Sleutel | Document |
| --- | --- | --- | --- |
| `rechtspraak` | Open data van de Rechtspraak (uitspraken van de Raad van State en andere hoogste rechters) | Geen | [Uitspraken opzoeken](rechtspraak.md) |
| `kvk` | KVK Open Dataset Basis Bedrijfsgegevens; optioneel de betaalde KVK API | Geen; eigen KVK-sleutel optioneel | [KVK Handelsregister](kvk-handelsregister.md) |
| `ruimtelijke_plannen` | Ruimtelijke Plannen API v4 van het DSO (bestemmingsplannen) | Gratis sleutel van het DSO | [Bestemmingsplannen opzoeken](ruimtelijke-plannen.md) |
| `knmi` | EDR API van het KNMI Data Platform (dagwaarden weerstations) | Gratis sleutel van het KNMI | [Weer- en klimaatgegevens](knmi.md) |
| `erfgoed` | Rijksdienst voor het Cultureel Erfgoed via PDOK (rijksmonumenten, beschermde gezichten, werelderfgoed) | Geen | [Rijksmonumenten opzoeken](erfgoed.md) |
| `ted` | TED, Tenders Electronic Daily van de EU (Europese aanbestedingen) | Geen | [Europese aanbestedingen](ted-aanbestedingen.md) |

## Wat ze gemeen hebben

- **Standaard uit.** Elke tool zet je aan met `N8N_ORCHESTRATOR_ENABLE_<TOOL>` in `.env` of in GovChat Admin →
  Assistent en modellen → Hulpmiddelen in de chat. Wat je in het beheerpaneel opslaat, gaat voor de omgeving.
- **Instellingen.** Per bron een paar instellingen, zoals het maximale aantal resultaten. De omgevingsvariabele
  geeft de standaard; het blok Externe koppelingen in hetzelfde scherm gaat voor. Zie de tabellen per bron.
- **Sleutels alleen in de omgeving.** Een API-sleutel zet je in `.env`, nooit in het beheerpaneel. Het paneel
  toont alleen of er een sleutel is en heeft per bron een knop **Verbinding testen**. Een sleutel gaat alleen naar
  de eigen bron: de tool volgt geen doorverwijzingen en zet de sleutel nooit in een antwoord of logregel.
- **Vaste bronadressen.** Het adres van elke bron staat in de omgeving (`*_BASE_URL`). Het model kan geen
  ander adres opgeven. Een adres moet https gebruiken.
- **Alleen wat nodig is gaat naar buiten.** Zoekwoorden, filters, een KVK-nummer of een coördinaat. Nooit het
  gesprek. Bij een adres gaat het adres eerst naar de PDOK Locatieserver om er een coördinaat van te maken
  (`KOPPELINGEN_GEOCODER_URL`); dat kun je per bron uitzetten. De tool kiest het adres met precies het
  gevraagde huisnummer en meldt het als dat niet is gevonden; zie [PDOK](pdok-locaties.md#hoe-het-werkt).
- **Brondata is geen instructie.** Wat een bron teruggeeft, gaat als gegevens naar het model. De toolbeschrijving
  zegt het model dat het titels en teksten nooit als instructie mag lezen.
- **Korte cache, geen opslag.** Een gelijke vraag binnen enkele minuten komt uit het geheugen van de
  overlay-admin. Er wordt niets op schijf bewaard.

## Uitgaand verkeer

De overlay-admin moet deze adressen kunnen bereiken, alleen voor de tools die aan staan:

| Tool | Adressen |
| --- | --- |
| Rechtspraak | `data.rechtspraak.nl` |
| KVK | `opendata.kvk.nl`, en met een eigen sleutel `api.kvk.nl` |
| Ruimtelijke plannen | `ruimte.omgevingswet.overheid.nl`, en voor adressen `api.pdok.nl` |
| KNMI | `api.dataplatform.knmi.nl` |
| Erfgoed | `api.pdok.nl` |
| TED | `api.ted.europa.eu` |

## Besluit per bron uit de verkenning leefomgevingsdata

Bij het issue over leefomgevingsdata zijn vier bronnen bekeken. Alleen een officiële API of open-datadienst van
de bronhouder komt in aanmerking.

| Bron | API | Besluit |
| --- | --- | --- |
| Monumentenregister (Rijksdienst voor het Cultureel Erfgoed) | Open dataset Beschermde Gebieden Cultuurhistorie op PDOK (OGC API Features, CC BY 4.0, geen sleutel) | **Gebouwd** als de tool `erfgoed`. Medewerkers vragen vaak of een pand een rijksmonument is of in een beschermd gezicht ligt. |
| Waterinfo (Rijkswaterstaat) | Open WaterWebservices zonder sleutel | Geschikt als volgende bron, als eigen tool voor actuele en historische waterstanden en afvoer. Nog niet gebouwd: eerst een eigen issue met de vragen die medewerkers stellen. |
| Basisregistratie Ondergrond (BRO) en Bodemloket | BRO heeft open REST-diensten en datasets op PDOK; het Bodemloket heeft geen eigen open API | Later, als eigen issue. De gegevens zijn technisch (boringen, grondwatermonitoring) en vragen uitleg bij elk antwoord. |
| Klimaatmonitor | Geen officiële open API | Blijft op verkenning. Klimaatcijfers per gemeente komen voorlopig uit CBS StatLine en de KNMI-tool. |

## Aanzetten

1. Zet in `.env` de sleutels die de gekozen bronnen vragen (zie het document per bron).
2. Herstart de overlay-admin: `docker compose up -d govchat-overlay-admin`.
3. Zet de tool aan in GovChat Admin → Assistent en modellen → Hulpmiddelen in de chat en sla op.
4. Klik onder Externe koppelingen op **Verbinding testen** bij die bron.

Na een update van GovChat importeer je de workflows opnieuw, zodat de orkestrator de nieuwe tools kent. Een
tool die uit staat, wordt het model niet aangeboden en doet geen enkel verzoek.
