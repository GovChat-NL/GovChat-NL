# Anonimiseren

Doet voorstellen om persoonsgegevens en andere gegevens in een document te lakken; de gebruiker beslist en downloadt een gelakte PDF.

Versie 1.0.1, werkt met GovChat-NL >=2026.10.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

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

## Toets

Antwoorden op de [toetsvragen](../../docs/toetsvragen.md), met hetzelfde nummer. Ze helpen bij de toets door de FG, de CISO en de AI-officer, maar vervangen die niet.

### Wat het doet

1. Medewerkers die documenten openbaar maken, bijvoorbeeld bij een Woo-verzoek. Ze uploaden een PDF, Word-document, e-mail of afbeelding, beoordelen elk lakvoorstel en downloaden een gelakte PDF met inventarislijst.
2. Als alle voorstellen zijn beoordeeld en de eindcontrole na de export geen leesbare gelakte gegevens meer vindt.
3. De app verdwijnt uit het menu en `/api/anonimiseren` geeft 404. De detectiecontainer volgt `docker-compose.anonimiseren.yml`; zet die ook uit als de app uit staat.

### Gegevens (FG)

4. Ongelakte documenten, dus vrijwel altijd persoonsgegevens en mogelijk bijzondere persoonsgegevens.
5. Naar de detectiecontainer `govchat-anonimiseren` op de eigen server, zonder verbinding naar buiten. Alleen als de beheerder *Laat het taalmodel meelezen* aanzet (`ANONIMISEREN_LLM_ENABLED`), gaat tekst via LiteLLM naar het model.
6. Documenten, voorstellen en beslissingen 14 dagen (`ANONIMISEREN_RETENTION_DAYS`), hooguit 25 per gebruiker, in de datamap van de adminservice. In te stellen via `.env` of GovChat Admin → Anonimiseren.
7. Alleen de gebruiker zelf. Een tweede beoordelaar krijgt een controle-exemplaar via de eigen kanalen van de organisatie.
8. Nee. De logboeken van de adminservice en de detectieservice bevatten geen inhoud van documenten.
9. Ja, de gebruiker verwijdert het document als hij klaar is.

### Beveiliging (CISO)

10. De container `govchat-anonimiseren`: geen volume, alleen-lezen bestandssysteem, geen gepubliceerde poort, intern netwerk zonder verbinding naar buiten.
11. Geen eigen geheimen; alleen de LiteLLM-sleutel als het taalmodel aan staat.
12. Uit de sessie van LibreChat, gecontroleerd door de adminservice.
13. Ja. Het document is gegevens; tekst erin stuurt de herkenning of het model niet.
14. De images in `docker-compose.yml` staan vast op een versie; zie de image-pins daar.
15. Ja, met [toegang tot apps](../../docs/toegang-tot-apps.md).

### AI-verordening (AI-officer)

16. Standaard geen taalmodel. Met het taalmodel aan: het model uit `ANONIMISEREN_MODEL`; de organisatie kiest zelf.
17. Nee. De app doet voorstellen; de medewerker beslist wat wordt gelakt.
18. Ja. Elk voorstel is als voorstel herkenbaar en wordt pas gelakt na een keuze van de medewerker.
19. Nee. De medewerker beslist per voorstel en blijft verantwoordelijk voor de openbaarmaking.
20. In de app en in [docs/anonimiseren.md](../../docs/anonimiseren.md): de herkenning kan iets missen; daarom de eindcontrole en het advies een tweede beoordelaar te laten meekijken.

## Beheer

**Functioneel beheerder.** Het taalmodel en de bewaartermijn (standaard 14 dagen) in GovChat Admin → Anonimiseren. Zie docs/anonimiseren.md.

**Technisch beheerder.** Profiel `govchat-admin` en het Compose-bestand `docker-compose.anonimiseren.yml` voor de detectieservice.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/anonimiseren/testgegevens/README.md`.

Tests van de functionaliteit zelf: `tests/anonimiseren/core.test.js`, `tests/anonimiseren/service.test.js`, `tests/anonimiseren/routes.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
