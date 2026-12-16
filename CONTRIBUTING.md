# Bijdragen aan GovChat-NL

Fijn dat je wilt bijdragen. Dit document wijst je de weg; de werkregels zelf staan in [AGENTS.md](AGENTS.md) en gelden voor mensen en AI-codeerassistenten.

Iedereen die meedoet, houdt zich aan de [gedragscode](CODE_OF_CONDUCT.md).

## Vragen, fouten en wensen

| Je wilt | Gebruik |
|---|---|
| Een vraag stellen of een idee bespreken | [Discussions](https://github.com/govchat-nl/govchat-nl/discussions) |
| Een fout melden | [Een issue met het formulier *Een fout melden*](https://github.com/govchat-nl/govchat-nl/issues/new/choose) |
| Een verbetering of nieuwe functionaliteit voorstellen | [Een issue met het formulier voor een wens of een nieuwe functionaliteit](https://github.com/govchat-nl/govchat-nl/issues/new/choose) |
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
