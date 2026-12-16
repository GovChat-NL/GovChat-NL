# Versimpelaar

Herschrijft een tekst of document naar taalniveau B1 of B2, met behoud van betekenis en vaste termen.

Versie 1.0.0, werkt met GovChat-NL >=2027.1.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

## Use case

**Voor wie.** Medewerkers die brieven, webteksten of besluiten begrijpelijker willen maken voor inwoners.

**Wat het doet.** De app herschrijft een geplakte tekst of één document naar taalniveau B1 of B2. Vaste termen die de gebruiker opgeeft, blijven letterlijk staan. Na het herschrijven volgt een automatische controle per tekstdeel.

**Stappen.**

1. Open Apps → Versimpelaar en kies B1 of B2.
2. Plak tekst of upload één document en controleer de uitgelezen tekst.
3. Geef eventueel woorden op die niet mogen veranderen.
4. Kies Vereenvoudigen en vergelijk bron en resultaat naast elkaar.
5. Kopieer het resultaat na eigen controle.

**Wanneer werkt het goed.** De betekenis, bedragen, datums en opgegeven termen zijn gelijk gebleven, de aandachtspunten zijn leeg of verklaarbaar, en de tekst leest op het gekozen niveau.

## Waar gaat de data heen

De tekst gaat via LiteLLM naar het taalmodel dat de organisatie heeft ingesteld (`VERSIMPELAAR_MODEL`, standaard `govchat-versimpelaar`). De orkestratortool loopt via n8n. Er gaat niets naar andere externe diensten. Resultaten blijven 30 dagen op de server voor het eigen account; uitgelezen uploadtekst 24 uur.

## Check op privacy, beveiliging en de AI Act

Korte antwoorden, zodat elke organisatie zelf kan besluiten. Dit vervangt geen DPIA.

### Privacy

- **Verwerkt het persoonsgegevens?** Alleen als de gebruiker ze in de tekst zet. De app vraagt daar niet om.
- **Waar staat de data?** In de datamap van GovChat Admin, per account, met een bewaartermijn. De aanbieder van het taalmodel kan eigen logboeken hebben; dat regelt de beheerder in het contract.

### Beveiliging

- **Kan tekst in een document het model sturen?** De tekst is voor het model alleen gegevens; opdrachten in de tekst worden herschreven, niet uitgevoerd.
- **Wie kan het resultaat zien?** Alleen de gebruiker zelf. Het beheerpaneel toont geen inhoud.

### AI Act

- **Welke risicoklasse?** Geen hoog risico: het is een schrijfhulp en neemt geen besluiten over personen.
- **Transparantie?** De app zegt dat de tekst door AI is herschreven en vraagt de gebruiker het resultaat zelf te controleren.

## Beheer

**Functioneel beheerder.** Taalniveau-uitleg, standaard vaste termen en limieten in GovChat Admin → Versimpelaar. Zie docs/versimpelaar.md.

**Technisch beheerder.** Profiel `govchat-admin` (GovChat Admin) en, voor de tool in de chat, `orkestrator`. Een model `govchat-versimpelaar` in LiteLLM.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/versimpelaar/testgegevens/brief.txt`.

Tests van de functionaliteit zelf: `tests/versimpelaar/core.test.js`, `tests/versimpelaar/service.test.js`, `tests/versimpelaar/routes.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
