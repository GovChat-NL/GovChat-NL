# Beleidskompas

Helpt een beleidsmedewerker bij een beleidsafweging in vier stappen, met bronvermelding.

Versie 1.0.0, werkt met GovChat-NL >=2027.1.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

## Use case

**Voor wie.** Beleidsmedewerkers die een beleidsafweging willen uitwerken.

**Wat het doet.** De app begeleidt een casus in vier stappen. Per stap zoekt hij passende passages in brondocumenten en geeft een uitwerking met bronnen.

**Stappen.**

1. Open Apps → Beleidskompas.
2. Beschrijf de casus in het gesprek.
3. Doorloop de stappen en lees per stap de uitwerking met bronnen.
4. Geef feedback met duim omhoog of omlaag.
5. Bewerk de uitwerking zelf verder.

**Wanneer werkt het goed.** Elke stap heeft een uitwerking met bronnen die echt in de brondocumenten staan. Zonder taalmodel is de uitvoer duidelijk als voorbeeld gemarkeerd.

## Waar gaat de data heen

De casus gaat via de bridge en n8n naar LiteLLM en het ingestelde model. Casussen zijn gewone LibreChat-gesprekken en volgen het bewaarbeleid van de chat. Feedback is anoniem.

## Check op privacy, beveiliging en de AI Act

Korte antwoorden, zodat elke organisatie zelf kan besluiten. Dit vervangt geen DPIA.

### Privacy

- **Verwerkt het persoonsgegevens?** Alleen als de gebruiker ze in de casus zet.
- **Waar staat de data?** In de LibreChat-database, zoals andere gesprekken.

### Beveiliging

- **Kunnen bronnen het model sturen?** Brondocumenten zijn gegevens, geen instructies.
- **Wie kan de casus zien?** Alleen de gebruiker zelf.

### AI Act

- **Welke risicoklasse?** Geen hoog risico: ondersteuning bij een afweging; het neemt geen besluiten.
- **Transparantie?** De uitwerking noemt bronnen en de medewerker blijft verantwoordelijk.

## Beheer

**Functioneel beheerder.** Stappen, hulpvragen en brondocumenten in GovChat Admin → Beleidskompas. Zie docs/beleidskompas.md.

**Technisch beheerder.** Profielen `orkestrator` (n8n en bridge) en `govchat-admin`.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/beleidskompas/testgegevens/casus.txt`.

Tests van de functionaliteit zelf: `overlay/src/apps/beleidskompas/tests/store.test.js`, `overlay/src/apps/beleidskompas/tests/beleidskompas-api.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
