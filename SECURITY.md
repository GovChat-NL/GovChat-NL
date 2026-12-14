# Beveiligingsbeleid

## Een kwetsbaarheid melden

Meld kwetsbaarheden **niet** in een openbaar issue of een pull request.

Gebruik [een privé beveiligingsmelding op GitHub](https://github.com/govchat-nl/govchat-nl/security/advisories/new) ("Report a vulnerability"). Beschrijf wat je hebt gevonden, hoe het te reproduceren is en welke versie of commit het betreft. Je krijgt binnen vijf werkdagen een eerste reactie.

## Ondersteunde versies

GovChat-NL is een referentie-implementatie en niet als zodanig productierijp (zie README). Beveiligingsfixes landen op `dev` en gaan met de volgende release naar `main`. Oudere tags krijgen geen fixes.

## Wat we automatisch controleren

- Dependabot-updates voor GitHub Actions, npm, pip en Docker-basisimages.
- CodeQL (JavaScript, Python en GitHub Actions), gitleaks op nieuwe commits, dependency review op PR's en zizmor voor workflowbeveiliging.

Zie [docs/kwaliteit-en-beveiliging.md](docs/kwaliteit-en-beveiliging.md) voor de volledige opzet.
