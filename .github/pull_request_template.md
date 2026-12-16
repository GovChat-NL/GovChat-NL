## Probleem

<!-- Wat ging er mis of wat ontbrak, en hoe merkte je dat? -->

## Oplossing

<!-- Wat verandert er? Noem gewijzigde workflow-id's, webhookpaden, omgevingsvariabelen of outputschema's expliciet. -->

## Tests

<!-- Welke tests heb je gedraaid, met aantallen. Welke faalden al op dev vóór deze wijziging? Wat kon je niet testen? -->

- [ ] `make lint`
- [ ] Relevante tests uit de tabel in AGENTS.md
- [ ] Bij een tool- of promptwijziging: eval-cases toegevoegd en `make eval-static` groen

## Uitrol

<!-- Wat moet een beheerder doen: workflows opnieuw importeren, image builden, .env aanpassen? Of: niets. Een handeling bij het bijwerken hoort als script in migraties/ (zie docs/migraties.md). -->

## Checklist

- [ ] Geen geheimen, persoonsgegevens of echte gesprekken in code, tests of fixtures
- [ ] Documentatie in `docs/` en `.env.example` bijgewerkt waar nodig
