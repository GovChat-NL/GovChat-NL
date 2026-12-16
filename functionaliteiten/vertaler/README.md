# Vertaler

Vertaalt teksten en documenten, met beschermde woorden en een automatische controle per tekstdeel.

Versie 1.0.0, werkt met GovChat-NL >=2027.1.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

## Use case

**Voor wie.** Medewerkers die een tekst of document in een andere taal nodig hebben, bijvoorbeeld voor inwoners die het Nederlands niet goed beheersen.

**Wat het doet.** De app vertaalt een tekst of één document naar de gekozen taal, met beschermde woorden en een controle per tekstdeel.

**Stappen.**

1. Open Apps → Vertaler en kies bron- en doeltaal.
2. Kies de aanspreekvorm.
3. Plak tekst of upload één document.
4. Voeg woorden toe die niet vertaald mogen worden.
5. Kies Vertalen en lees de aandachtspunten.

**Wanneer werkt het goed.** De vertaling is compleet, beschermde woorden staan er letterlijk in, en de controle meldt geen weglatingen.

## Waar gaat de data heen

De tekst gaat via LiteLLM naar het ingestelde model (`VERTALER_MODEL`, standaard `govchat-default`). Geen n8n en geen andere externe diensten. Vertalingen blijven op de server voor het eigen account; uitgelezen uploadtekst 24 uur.

## Check op privacy, beveiliging en de AI Act

Korte antwoorden, zodat elke organisatie zelf kan besluiten. Dit vervangt geen DPIA.

### Privacy

- **Verwerkt het persoonsgegevens?** Alleen als de gebruiker ze in de tekst zet.
- **Waar staat de data?** In de datamap van GovChat Admin, per account. Logboeken van de modelaanbieder regelt de beheerder.

### Beveiliging

- **Kan tekst het model sturen?** Nee; opdrachten in de brontekst worden vertaald, niet uitgevoerd.
- **Wie ziet vertalingen?** Alleen de gebruiker zelf.

### AI Act

- **Welke risicoklasse?** Geen hoog risico: vertaalhulp zonder besluiten over personen.
- **Transparantie?** De app meldt dat de vertaling door AI is gemaakt en toont aandachtspunten.

## Beheer

**Functioneel beheerder.** Talenlijst, standaard beschermde woorden en limieten in GovChat Admin → Vertaler. Zie docs/vertaler.md.

**Technisch beheerder.** Profiel `govchat-admin`. Geen n8n nodig. Een model in LiteLLM.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/vertaler/testgegevens/bericht.txt`.

Tests van de functionaliteit zelf: `tests/vertaler/core.test.js`, `tests/vertaler/service.test.js`, `tests/vertaler/routes.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
