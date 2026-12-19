# Maintainers

Wie welk onderdeel van GovChat-NL onderhoudt, en voor welke organisatie. Wat een maintainer doet en hoe je het wordt, staat in [GOVERNANCE.md](GOVERNANCE.md#rollen). Het bestand [`.github/CODEOWNERS`](.github/CODEOWNERS) volgt deze lijst: GitHub vraagt bij een pull request automatisch een review van de maintainers van de onderdelen die hij raakt.

Een wijziging in deze lijst gaat via een gewone pull request, die ook `CODEOWNERS` bijwerkt.

## Maintainers

| Naam | GitHub | Organisatie | Onderdelen |
|---|---|---|---|
| Jeannot Damoiseaux | [@jeannotdamoiseaux](https://github.com/jeannotdamoiseaux) | Provincie Limburg | Alle onderdelen |
| Kevin van Dinther | [@kvand137](https://github.com/kvand137) | Gemeente Meierijstad | Alle onderdelen |
| Marjolein van Erp | [@marjoleinverp](https://github.com/marjoleinverp) | Gemeente Meierijstad | Alle onderdelen |

Elk onderdeel heeft zo minstens twee maintainers, van twee organisaties. Wil je maintainer worden van een onderdeel, lees dan [Maintainer worden](GOVERNANCE.md#maintainer-worden).

## Onderdelen

| Onderdeel | Paden |
|---|---|
| Chat en overlay op LibreChat | `overlay/`, `librechat.yaml`, `docs/OVERRIDES.md`, `docs/TRANSLATIONS.md` |
| Beheerpaneel GovChat Admin | `services/admin-overlay/` |
| Orkestrator, agents en n8n-workflows | `agents/`, `n8n/`, `bridge/`, `n8n-openai-bridge/` |
| Apps (Versimpelaar, Vertaler, Transcriptie, Anonimiseren, Alt-teksten, Beleidskompas) | `services/anonimiseren/`, `agents/beleidskompas/` en de bijbehorende delen van `overlay/` |
| Kennisbank en documentverwerking | `services/document-library/`, `services/document-extractor/`, `services/tika*/`, `services/projects-rag-router/` |
| OpenBesluitvorming | `services/openbesluitvorming-*/` |
| Modellen en LiteLLM | `litellm/` |
| Deployment, Compose en migraties | `docker-compose*.yml`, `nginx/`, `migraties/`, `scripts/` |
| CI, beveiliging en werkregels | `.github/`, `security/`, `AGENTS.md`, `SECURITY.md`, `GOVERNANCE.md`, `MAINTAINERS.md` |
| Documentatie | `docs/`, `README.md` |

Voor de [website](https://github.com/GovChat-NL/GovChat-NL.github.io) gelden dezelfde maintainers als voor de documentatie. Krijgt een onderdeel eigen maintainers, dan komt hier een kolom bij en een regel in `CODEOWNERS`.

## Oud-maintainers

Nog niemand.
