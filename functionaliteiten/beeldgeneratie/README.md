# Afbeeldingen maken

Maakt een afbeelding van een beschrijving in gewone taal, in de chat en in een eigen venster.

Versie 1.0.0, werkt met GovChat-NL >=2027.1.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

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

## Beheer

**Functioneel beheerder.** Aan- en uitzetten in GovChat Admin → Functionaliteiten. Zie docs/afbeeldingen-maken.md.

**Technisch beheerder.** Profielen `orkestrator` en `govchat-admin`, `N8N_ENABLE_IMAGE_TOOL` en `IMAGE_JOBS_ENABLED`, en een beeldmodel in LiteLLM.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/beeldgeneratie/testgegevens/beschrijving.txt`.

Tests van de functionaliteit zelf: `tests/image-tool-identity.test.js`, `tests/image-request-compatibility.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
