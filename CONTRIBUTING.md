# Bijdragen aan GovChat-NL

Fijn dat je wilt bijdragen. Dit document wijst je de weg; de werkregels zelf staan in [AGENTS.md](AGENTS.md) en gelden voor mensen en AI-codeerassistenten.

Iedereen die meedoet, houdt zich aan de [gedragscode](CODE_OF_CONDUCT.md).

## Vragen, fouten en wensen

| Je wilt | Gebruik |
|---|---|
| Een vraag stellen of een idee bespreken | [Discussions](https://github.com/govchat-nl/govchat-nl/discussions) |
| Een fout melden | [Een issue met het formulier *Een fout melden*](https://github.com/govchat-nl/govchat-nl/issues/new/choose) |
| Een verbetering of nieuwe functionaliteit voorstellen | [Een issue met het formulier voor een wens of een nieuwe functionaliteit](https://github.com/govchat-nl/govchat-nl/issues/new/choose) |
| Een grote wijziging voorstellen (architectuur, bijwerken, beveiliging, licentie, werkwijze) | [Een issue met het formulier *Een grote wijziging voorstellen (RFC)*](https://github.com/govchat-nl/govchat-nl/issues/new/choose), zie [GOVERNANCE.md](GOVERNANCE.md#grote-wijzigingen-het-rfc-proces) |
| Een kwetsbaarheid melden | [Een privé beveiligingsmelding](https://github.com/govchat-nl/govchat-nl/security/advisories/new), zie [SECURITY.md](SECURITY.md) |

Issues zijn voor afgesproken werk. Zet nooit persoonsgegevens, echte gesprekken, interne documenten of geheimen in een issue of discussie: die zijn openbaar.

## Kies wat je bouwt

| Je bouwt | Volg |
|---|---|
| Een app met een eigen scherm naast de chat | [Een app aansluiten op GovChat](docs/apps/aansluiten.md) |
| Een tool voor de assistent via het beheerpaneel (nieuws, feestdagen, grafieken) | [Een tool toevoegen](docs/tool-toevoegen.md) |
| Een n8n-workflow, sub-agent of MCP-koppeling voor de orkestrator | [agents/CONTRIBUTING.md](agents/CONTRIBUTING.md) |
| Een wijziging aan LibreChat zelf (overrides, vertalingen) | [OVERRIDES.md](docs/OVERRIDES.md) en [TRANSLATIONS.md](docs/TRANSLATIONS.md) |
| Iets anders | De documentatie in [`docs/`](docs/) over je onderwerp |

## Eisen aan een functionaliteit

Een functionaliteit, bestaand of nieuw, wordt opgenomen als ze aan deze punten voldoet. Waarom, staat in [hoe het werkt](docs/hoe-het-werkt.md). Het [PR-sjabloon](.github/pull_request_template.md) heeft er een vinklijst voor.

1. **Use case.** Er is beschreven voor wie ze is, wat ze doet, de stappen, en wanneer ze goed werkt.
2. **Testgegevens.** Verzonnen en als zodanig herkenbaar. Nooit echte persoonsgegevens.
3. **Automatische test.** Een test laat zien dat ze werkt, en ook dat er niets van draait als ze uit staat.
4. **Standaard uit.** Na installatie staat ze uit. Aanzetten is een bewuste keuze. Uitzondering: een verbetering van een bestaande functie die geen nieuwe soort gegevens naar een nieuwe partij stuurt, en geen nieuwe sleutel of dienst vraagt, mag standaard aan staan. Bijvoorbeeld afbeeldingen in een geüploade PDF laten beschrijven door het model dat de tekst van dat document al krijgt. Ze is dan wel uit te zetten, en [UPGRADE.md](UPGRADE.md) meldt dat ze aan gaat.
5. **Los aan en uit te zetten.** Uitzetten laat niets anders omvallen.
6. **Alleen wat nodig is.** Geen extra onderdelen die de functionaliteit niet echt gebruikt. Gebruik n8n alleen voor werk dat echt meerdere stappen achter elkaar uitvoert.
7. **Duidelijk waar data heen gaat.** Gebruikt ze een externe dienst of een ander taalmodel, dan staat dat in de beschrijving.
8. **Toets.** Het document van de functionaliteit beantwoordt de [toetsvragen](docs/toetsvragen.md) onder een kop *Toets*, zodat elke organisatie zelf kan besluiten.
9. **Geen geheimen in de code.** Wachtwoorden en sleutels komen uit de omgeving.
10. **Vaste versies.** Geen `latest` of `main` voor gebruikte images.
11. **Beschrijving voor de beheerders.** Wat de functioneel beheerder instelt (in `.env` en in GovChat Admin, met het paneel als winnaar), en wat de technisch beheerder op het systeem moet regelen. Nieuwe instellingen staan in `.env.example` en, als ze in het paneel staan, in [`docs/beheerpaneel-instellingen.json`](docs/beheerpaneel-instellingen.json). `scripts/check-instellingen.py` controleert dat.
12. **Wijzigingen zichtbaar.** Elke wijziging staat in [`CHANGELOG.md`](CHANGELOG.md). Zodra functionaliteiten een eigen versienummer hebben, zegt een functionaliteit ook met welke versies van de kern ze werkt, en gaat een nieuwe MINOR- of MAJOR-versie opnieuw langs de toets.

Een bestaande functionaliteit die nog niet aan alle punten voldoet, blijft werken. Een wijziging eraan brengt haar een stap dichterbij, niet verder weg.

## Wie beslist

Maintainers beoordelen en mergen pull requests; welke onderdelen ze onderhouden, staat in [MAINTAINERS.md](MAINTAINERS.md). Een grote wijziging, zoals een nieuw onderdeel in de stack of iets waarvoor beheerders bij het bijwerken iets moeten doen, bespreken we eerst in een RFC. Hoe dat gaat, hoe je maintainer wordt en hoe de roadmap tot stand komt, staat in [GOVERNANCE.md](GOVERNANCE.md).

## Werkwijze in het kort

1. Maak een branch vanaf `dev` en open de PR naar `dev`.
2. Eén doel per PR, commitberichten volgens Conventional Commits.
3. Draai de tests die bij je wijziging horen; de tabel staat in [AGENTS.md](AGENTS.md#voordat-je-een-pr-opent).
4. Vul [het PR-sjabloon](.github/pull_request_template.md) in: probleem, oplossing, tests en uitrol.
5. Documentatie in het Nederlands, in gewone zinnen, voor beheerders van een overheidsorganisatie.

## Standaarden voor koppelingen

- Nieuwe functies in de chat lopen via de orkestrator, als tool.
- Beschrijf elke koppeling eerst als contract: welke acties, wat erin gaat en wat eruit komt. Schrijf dat contract in de vorm van MCP-tools, ook als de koppeling nu nog via n8n loopt.
- De gebruiker komt altijd uit een gecontroleerd token, nooit uit wat het taalmodel invult.

## Beveiliging

Commit nooit geheimen, persoonsgegevens of echte gesprekken. Meld kwetsbaarheden volgens [SECURITY.md](SECURITY.md), niet in een openbaar issue.
