# Beveiligingsbeleid

## Een kwetsbaarheid melden

Meld kwetsbaarheden **niet** in een openbaar issue of een pull request.

Gebruik [een privé beveiligingsmelding op GitHub](https://github.com/govchat-nl/govchat-nl/security/advisories/new) ("Report a vulnerability"). Beschrijf wat je hebt gevonden, hoe het te reproduceren is en welke versie of commit het betreft. Je krijgt binnen vijf werkdagen een eerste reactie.

## Ondersteunde versies

GovChat-NL brengt elk kwartaal een genummerde versie uit, in de vorm `JJJJ.M.patch` (bijvoorbeeld `2026.10.0`). Hoe dat werkt, staat in [docs/releases.md](docs/releases.md). Welke versie een server draait, zie je in GovChat Admin onder **Status** en onderaan de zijbalk.

| Versie | Beveiligingsfixes |
| --- | --- |
| De nieuwste kwartaalrelease | Ja, als patchrelease (bijvoorbeeld `2026.10.1`) |
| De kwartaalrelease daarvoor | Alleen fixes voor ernstige kwetsbaarheden, tot drie maanden na de nieuwste release |
| Oudere versies | Nee. Werk bij naar de nieuwste release |
| `dev` en `-dev`-versies | Fixes landen hier eerst, maar zonder belofte: gebruik `dev` niet in productie |

Zo heeft een organisatie na elke release een kwartaal om bij te werken en blijft ze in die tijd beschermd tegen ernstige lekken. Een fix voor een gemelde kwetsbaarheid komt in een patchrelease met een [beveiligingsadvies](https://github.com/govchat-nl/govchat-nl/security/advisories), zodat beheerders weten dat ze moeten bijwerken.

Dit beleid geldt vanaf de eerste genummerde release. Tot dan is er geen ondersteunde versie en landen fixes op `dev` en daarna op `main`. GovChat-NL is nog een referentie-implementatie (zie README); dit beleid is een inspanning van het project, geen garantie of serviceafspraak.

GovChat-NL draait op onderdelen van andere partijen (LibreChat, n8n, LiteLLM en andere). Een kwetsbaarheid in zo'n onderdeel meld je bij die partij. Wij nemen hun fix over in een patchrelease zodra die er is.

## Wat we automatisch controleren

- Dependabot-updates voor GitHub Actions, npm, pip en Docker-basisimages.
- Ondertekende images met een herkomstverklaring en SBOM, en een kwetsbaarhedenscan van elk image; controleren kan met `make images-controleren` (zie [docs/images-uit-ci.md](docs/images-uit-ci.md)).
- CodeQL (JavaScript, Python en GitHub Actions), gitleaks op nieuwe commits, dependency review op PR's en zizmor voor workflowbeveiliging.

Zie [docs/kwaliteit-en-beveiliging.md](docs/kwaliteit-en-beveiliging.md) voor de volledige opzet.
