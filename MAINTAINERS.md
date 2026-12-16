# Maintainers

Wie welk onderdeel van GovChat-NL onderhoudt, en voor welke organisatie. Wat een maintainer doet en hoe je het wordt, staat in [GOVERNANCE.md](GOVERNANCE.md#rollen). Het bestand [`.github/CODEOWNERS`](.github/CODEOWNERS) volgt deze lijst: GitHub vraagt bij een pull request automatisch een review van de maintainers van de onderdelen die hij raakt.

Een wijziging in deze lijst gaat via een gewone pull request, die ook `CODEOWNERS` bijwerkt.

## Onderdelen

| Onderdeel | Paden | Organisatie van de maintainers |
|---|---|---|
| Chat en overlay op LibreChat | `overlay/`, `librechat.yaml`, `docs/OVERRIDES.md`, `docs/TRANSLATIONS.md` | Provincie Limburg |
| Beheerpaneel GovChat Admin | `services/admin-overlay/` | Provincie Limburg |
| Orkestrator, agents en n8n-workflows | `agents/`, `n8n/`, `bridge/`, `n8n-openai-bridge/` | Provincie Limburg |
| Apps (Versimpelaar, Vertaler, Transcriptie, Anonimiseren, Beleidskompas) | `services/anonimiseren/`, `agents/beleidskompas/` en de bijbehorende delen van `overlay/` | Provincie Limburg |
| Kennisbank en documentverwerking | `services/document-library/`, `services/document-extractor/`, `services/tika*/`, `services/projects-rag-router/` | Provincie Limburg |
| OpenBesluitvorming | `services/openbesluitvorming-*/` | Provincie Limburg |
| Modellen en LiteLLM | `litellm/` | Provincie Limburg |
| Deployment, Compose en migraties | `docker-compose*.yml`, `nginx/`, `migraties/`, `scripts/` | Provincie Limburg |
| CI, beveiliging en werkregels | `.github/`, `security/`, `AGENTS.md`, `SECURITY.md`, `GOVERNANCE.md`, `MAINTAINERS.md` | Provincie Limburg |
| Documentatie | `docs/`, `README.md` | Provincie Limburg |

Voor de [website](https://github.com/GovChat-NL/GovChat-NL.github.io) gelden dezelfde maintainers als voor de documentatie.

## Maintainers

| Organisatie | Aantal maintainers | Onderdelen |
|---|---|---|
| Provincie Limburg | 1 | Alle onderdelen |

Elk onderdeel heeft nu één maintainer, van één organisatie. Volgens [GOVERNANCE.md](GOVERNANCE.md#samenwerken-tussen-organisaties) streven we naar minstens twee maintainers per onderdeel, van verschillende organisaties. Wil je maintainer worden van een onderdeel, lees dan [Maintainer worden](GOVERNANCE.md#maintainer-worden).

## Oud-maintainers

Nog niemand.
