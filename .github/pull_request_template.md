## Probleem

<!-- Wat ging er mis of wat ontbrak, en hoe merkte je dat? -->

## Oplossing

<!-- Wat verandert er? Noem gewijzigde workflow-id's, webhookpaden, omgevingsvariabelen of outputschema's expliciet. -->

## Tests

<!-- Welke tests heb je gedraaid, met aantallen. Welke faalden al op dev vóór deze wijziging? Wat kon je niet testen? -->

- [ ] `make lint`
- [ ] Relevante tests uit de tabel in AGENTS.md
- [ ] Bij een tool- of promptwijziging: eval-cases toegevoegd en `make eval-static` groen
- [ ] Bij een wijziging aan wat gebruikers zien: de [gebruikersronde](../docs/gebruikersronde.md) groen en de schermafbeeldingen bekeken

## Documentatie

<!-- Zie "Een PR is pas klaar als alles mee is" in AGENTS.md. Vink af, of schrijf waarom het niet van toepassing is. -->

- [ ] `docs/` (het onderwerp en documenten die het noemen)
- [ ] `README.md`, `UPGRADE.md` en zo nodig een migratie
- [ ] `.env.example` en `env-regels.json`
- [ ] Beheerdershandleiding: helpteksten in GovChat Admin en `docs/beheerpaneel-instellingen.json`
- [ ] Gebruikershandleiding in de app, met schermafbeeldingen
- [ ] Website: PR in GovChat-NL.github.io (link), pagina's gevonden met `npm run paginakaart`
- [ ] Roadmap en changelog: `Closes #…`; changelog volgt bij de release
- [ ] Gegenereerde bestanden opnieuw gemaakt (Helm-chart, workflows)

## Uitrol

<!-- Wat moet een beheerder doen: workflows opnieuw importeren, image builden, .env aanpassen? Of: niets. Een handeling bij het bijwerken hoort als script in migraties/ (zie docs/migraties.md). -->

## Nieuwe of gewijzigde functionaliteit

<!-- Alleen invullen bij een functionaliteit die een organisatie los aanzet (app, hulpmiddel, bron). Zie de eisen in CONTRIBUTING.md. Laat weg als het niet van toepassing is. -->

- [ ] Use case beschreven: voor wie, wat, de stappen, wanneer het goed werkt
- [ ] Verzonnen testgegevens en een test die laat zien dat het werkt én dat er niets draait als het uit staat
- [ ] Staat standaard uit (of valt onder de uitzondering in CONTRIBUTING.md), en uitzetten laat niets anders omvallen
- [ ] Alleen de onderdelen die echt nodig zijn
- [ ] Beschreven waar gegevens heen gaan, en de [toetsvragen](../docs/toetsvragen.md) beantwoord onder *Toets*
- [ ] Wat de functioneel beheerder instelt en wat de technisch beheerder op het systeem regelt staat in `docs/`, `.env.example` en zo nodig `docs/beheerpaneel-instellingen.json`

## Checklist

- [ ] Geen geheimen, persoonsgegevens of echte gesprekken in code, tests of fixtures
- [ ] Documentatie in `docs/` en `.env.example` bijgewerkt waar nodig
