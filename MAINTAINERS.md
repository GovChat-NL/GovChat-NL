# Maintainers

Wie welk onderdeel van GovChat-NL onderhoudt, en voor welke organisatie. Wat een maintainer doet en hoe je het wordt, staat in [GOVERNANCE.md](GOVERNANCE.md#rollen). In [`.github/CODEOWNERS`](.github/CODEOWNERS) staat wie van hen bij elke pull request automatisch een reviewverzoek van GitHub krijgt. Dat zijn alleen de maintainers die dat willen; de anderen vraag je zelf om een review als je die nodig hebt. Zo krijgt niet iedere maintainer een melding bij elke pull request en elke release naar `main`.

Een wijziging in deze lijst gaat via een gewone pull request. Stopt iemand als maintainer, haal de naam dan in dezelfde pull request uit `CODEOWNERS`.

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
| Apps (Versimpelaar, Vertaler, Vergelijken, Transcriptie, Anonimiseren, Alt-teksten, Beleidskompas) | `services/anonimiseren/`, `agents/beleidskompas/` en de bijbehorende delen van `overlay/` |
| Kennisbank en documentverwerking | `services/document-library/`, `services/document-extractor/`, `services/tika*/`, `services/projects-rag-router/` |
| OpenBesluitvorming | `services/openbesluitvorming-*/` |
| Modellen en LiteLLM | `litellm/` |
| Deployment, Compose en migraties | `docker-compose*.yml`, `nginx/`, `migraties/`, `scripts/` |
| CI, beveiliging en werkregels | `.github/`, `security/`, `AGENTS.md`, `SECURITY.md`, `GOVERNANCE.md`, `MAINTAINERS.md` |
| Documentatie | `docs/`, `README.md` |

Voor de [website](https://github.com/GovChat-NL/GovChat-NL.github.io) gelden dezelfde maintainers als voor de documentatie. Krijgt een onderdeel eigen maintainers, dan komt hier een kolom bij.

## Oud-maintainers

Nog niemand.
