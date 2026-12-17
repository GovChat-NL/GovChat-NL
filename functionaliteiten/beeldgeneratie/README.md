# Afbeeldingen maken

Maakt een afbeelding van een beschrijving in gewone taal, in de chat en in een eigen venster.

Versie 1.0.1, werkt met GovChat-NL >=2026.10.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

## Use case

**Voor wie.** Medewerkers die een illustratie nodig hebben voor een presentatie, nieuwsbrief of webpagina.

**Wat het doet.** Maakt een afbeelding van een beschrijving in gewone taal, in de chat (als hulpmiddel van de assistent) en in een eigen venster vanuit het app-menu.

**Stappen.**

1. Vraag in de chat om een afbeelding, of open het venster vanuit het app-menu.
2. Beschrijf wat je wilt zien.
3. Wacht op het resultaat.
4. Download de afbeelding of vraag om een aanpassing.

**Wanneer werkt het goed.** De afbeelding past bij de beschrijving en bevat geen tekst of personen die er niet om gevraagd zijn.

## Waar gaat de data heen

De beschrijving gaat via LiteLLM naar het beeldmodel (`N8N_LITELLM_IMAGE_MODEL`). Afbeeldingen blijven op de server volgens het bewaarbeleid; zie docs/afbeeldingen-maken.md.

## Check op privacy, beveiliging en de AI Act

Korte antwoorden, zodat elke organisatie zelf kan besluiten. Dit vervangt geen DPIA.

### Privacy

- **Verwerkt het persoonsgegevens?** Niet nodig. Vraag gebruikers geen echte personen te beschrijven.
- **Waar staat de data?** In de datamap, per gebruiker afgeschermd.

### Beveiliging

- **Wie kan een afbeelding openen?** Alleen de gebruiker die hem maakte; de proxy controleert dat.
- **Grenzen?** Grootte en aantal zijn begrensd.

### AI Act

- **Welke risicoklasse?** Geen hoog risico.
- **Transparantie?** Gemaakte afbeeldingen moeten als AI-gemaakt herkenbaar zijn wanneer ze gepubliceerd worden (artikel 50 AI Act); dat regelt de organisatie bij publicatie.

## Toets

Antwoorden op de [toetsvragen](../../docs/toetsvragen.md), met hetzelfde nummer. Ze helpen bij de toets door de FG, de CISO en de AI-officer, maar vervangen die niet.

### Wat het doet

1. Medewerkers die een illustratie of afbeelding nodig hebben. Ze beschrijven in de chat of in het venster wat ze willen, en krijgen een of meer afbeeldingen terug.
2. Als de afbeelding past bij de beschrijving en geen herkenbare echte personen of merken bevat die er niet in horen.
3. Het venster verdwijnt, `/api/image-jobs` geeft 404 en de workflow `govchat-image-generator-litellm` wordt niet gepubliceerd; de assistent biedt de tool niet meer aan.

### Gegevens (FG)

4. De beschrijving (prompt) van de gebruiker en eventueel een voorbeeldafbeelding. Daar kunnen persoonsgegevens in zitten als de gebruiker die meegeeft, zoals een foto van een persoon.
5. Via n8n en LiteLLM naar het beeldmodel uit `N8N_LITELLM_IMAGE_MODEL`. Geen andere externe diensten.
6. Gemaakte afbeeldingen 30 dagen (`GOVCHAT_GENERATED_IMAGE_RETENTION_DAYS`); de aanvraag in het venster 24 uur na afronding (`IMAGE_JOBS_TTL_HOURS`).
7. De gebruiker zelf, in zijn eigen gesprek of venster.
8. Mislukte uitvoeringen staan tijdelijk in n8n (718 uur). Logboeken van de modelaanbieder regelt de organisatie in het contract.
9. Ja, door het gesprek te verwijderen; anders na de bewaartermijn.

### Beveiliging (CISO)

10. De workflow in n8n (profiel `orkestrator`); geen eigen container. Verkeer naar buiten alleen via LiteLLM.
11. Geen eigen geheimen; n8n gebruikt de LiteLLM-sleutel uit `.env`.
12. Uit de sessie van LibreChat; het taalmodel vult de gebruiker nooit in.
13. Ja. De beschrijving is invoer voor het beeldmodel, geen opdracht aan de assistent.
14. De images in `docker-compose.yml` staan vast op een versie; zie de image-pins daar.
15. Ja, met [toegang tot apps](../../docs/toegang-tot-apps.md).

### AI-verordening (AI-officer)

16. Het beeldmodel in LiteLLM uit `N8N_LITELLM_IMAGE_MODEL`; de organisatie kiest zelf.
17. Nee. Wel geldt de transparantieplicht voor gemaakte beelden (deepfakes); zie vraag 18.
18. De gebruiker vraagt de afbeelding zelf aan de assistent of in het venster aan, dus weet dat ze met AI is gemaakt. Gebruikt de organisatie zo'n beeld naar buiten, dan vermeldt ze dat het met AI is gemaakt.
19. Nee. Ze maakt alleen een afbeelding op verzoek van de medewerker.
20. In [docs/afbeeldingen-maken.md](../../docs/afbeeldingen-maken.md) en de handleiding.

## Beheer

**Functioneel beheerder.** Aan- en uitzetten in GovChat Admin → Functionaliteiten. Zie docs/afbeeldingen-maken.md.

**Technisch beheerder.** Profielen `orkestrator` en `govchat-admin`, `N8N_ENABLE_IMAGE_TOOL` en `IMAGE_JOBS_ENABLED`, en een beeldmodel in LiteLLM.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/beeldgeneratie/testgegevens/beschrijving.txt`.

Tests van de functionaliteit zelf: `tests/image-tool-identity.test.js`, `tests/image-request-compatibility.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
