# Anonimiseren

Doet voorstellen om persoonsgegevens en andere gegevens in een document te lakken; de gebruiker beslist en downloadt een gelakte PDF.

Versie 1.0.0, werkt met GovChat-NL >=2027.1.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

## Use case

**Voor wie.** Medewerkers die documenten openbaar maken, bijvoorbeeld voor de Woo.

**Wat het doet.** De app doet voorstellen voor gegevens die niet openbaar kunnen, de gebruiker beoordeelt elk voorstel, en de app maakt een gelakte PDF met inventarislijst. Na elke export volgt een eindcontrole.

**Stappen.**

1. Open Apps → Anonimiseren en upload een document.
2. Beoordeel elk voorstel: lakken of niet.
3. Lak zelf extra passages waar nodig.
4. Download de gelakte PDF; de eindcontrole loopt eerst.
5. Laat eventueel een tweede beoordelaar het controle-exemplaar bekijken.

**Wanneer werkt het goed.** Alle voorstellen zijn beoordeeld, de eindcontrole slaagt, en de gelakte tekst staat echt niet meer in het bestand.

## Waar gaat de data heen

De herkenning draait in de container `govchat-anonimiseren` zonder verbinding naar buiten. Alleen als de beheerder *Laat het taalmodel meelezen* aanzet, gaat tekst via LiteLLM naar een model. Documenten blijven in de datamap van GovChat Admin tot de bewaartermijn verloopt.

## Check op privacy, beveiliging en de AI Act

Korte antwoorden, zodat elke organisatie zelf kan besluiten. Dit vervangt geen DPIA.

### Privacy

- **Verwerkt het persoonsgegevens?** Ja, dat is het doel: ze vinden en lakken. Ongelakte stukken blijven binnen de eigen omgeving.
- **Bewaartermijn?** Ongelakte documenten worden na de ingestelde termijn verwijderd; zie docs/anonimiseren.md.

### Beveiliging

- **Is gelakt echt weg?** Ja: de tekst onder een balk staat niet meer in het bestand, en de eindcontrole zoekt naar resten.
- **Kan de detectieservice data lekken?** Nee: geen volume, alleen-lezen, geen poort, intern netwerk zonder route naar buiten.

### AI Act

- **Welke risicoklasse?** Geen hoog risico: de app stelt voor en de mens beslist per passage.
- **Menselijk toezicht?** Verplicht: zonder beoordeling van alle voorstellen maakt de app geen PDF.

## Beheer

**Functioneel beheerder.** Het taalmodel en de bewaartermijn (standaard 14 dagen) in GovChat Admin → Anonimiseren. Zie docs/anonimiseren.md.

**Technisch beheerder.** Profiel `govchat-admin` en het Compose-bestand `docker-compose.anonimiseren.yml` voor de detectieservice.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/anonimiseren/testgegevens/README.md`.

Tests van de functionaliteit zelf: `tests/anonimiseren/core.test.js`, `tests/anonimiseren/service.test.js`, `tests/anonimiseren/routes.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
