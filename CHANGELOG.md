# Wijzigingsoverzicht

Wat er per versie van GovChat-NL is veranderd. Versies heten `JJJJ.M.patch` (bijvoorbeeld `2027.1.0`); zie [docs/releases.md](docs/releases.md) voor het versieschema, het ritme en hoe een release wordt gemaakt.

De lijsten komen uit de onderwerpregels van de commits (Conventional Commits) en worden gemaakt met `make changelog`. Alleen de sectie "Nog niet uitgebracht" wordt door dat commando overschreven; een uitgebrachte versie pas je zo nodig met de hand aan.

## Nog niet uitgebracht

Nog geen wijzigingen sinds de vorige versie.

## [2027.1.0] - 2026-12-17

De eerste genummerde versie van GovChat-NL. Vanaf nu heeft elke release een nummer (`JJJJ.M.patch`), releasenotes en een supportbeleid; de versie staat in GovChat Admin onder **Status** en onderaan de zijbalk. Omdat dit de eerste versie is, staat hieronder alles wat er tot nu toe in GovChat-NL is gekomen.

**Nieuw sinds de vorige stand van `main` (16 december):** persoonlijke beheerdersaccounts met rollen via de identiteitsprovider, het afhandelen van AVG-verzoeken (export en verwijdering per medewerker), `make backup` en `make restore` met een hersteltest, ondertekende images met SBOM en kwetsbaarhedenscan, een compliancepakket met sjablonen voor DPIA, Algoritmeregister en BIO2, wet- en regelgeving opzoeken via het Basiswettenbestand, een maandoverzicht van gebruik en kosten, een overzicht van de waardering van antwoorden, metrics voor de eigen monitoring, functionaliteiten los aan- en uitzetten, een Helm-chart voor Kubernetes, Tika 4.3, en een kern die zonder n8n kan draaien met de rest via profielen. Alle images van andere partijen staan nu op een vaste versie.

**Let op bij bijwerken:** volg [docs/bijwerken.md](docs/bijwerken.md) en draai `make migraties FASE=voor-start` vóór het starten en `make migraties FASE=na-start` daarna. Deze versie heeft nieuwe migraties, onder meer voor de Compose-profielen, Tika 4 en de vastgepinde images. Lees ook [UPGRADE.md](UPGRADE.md).

Sinds versie 2027.1.0.

### Nieuw

- **orkestrator**: verwijzen naar de app Anonimiseren ([#266](https://github.com/govchat-nl/govchat-nl/pull/266))
- **start**: startscherm in de huisstijl met logo, account, tools en Wat is er nieuw ([#386](https://github.com/govchat-nl/govchat-nl/pull/386))

### Opgelost

- **orkestrator**: doorvragen bij dubbelzinnige verwijzingen en een bruikbaar alternatief als iets niet kan ([#387](https://github.com/govchat-nl/govchat-nl/pull/387))

