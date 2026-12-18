# Kern en profielen

GovChat-NL bestaat uit een kleine kern en onderdelen die je los aanzet. De kern is genoeg om te chatten. Wat je verder nodig hebt, zet je aan met een Compose-profiel. Wat uit staat, draait ook echt niet: er is dan geen container voor.

Een bestaande installatie merkt hier niets van. Die krijgt bij het bijwerken het profiel `volledig`, dat precies start wat er tot nu toe altijd draaide.

## Wat is de kern?

| Onderdeel | Waarvoor |
| --- | --- |
| `librechat` | De chat zelf |
| `librechat-proxy` | De proxy voor de webinterface |
| `mongodb` | Gesprekken, gebruikers en instellingen |
| `redis` en `meilisearch` | Sessies en zoeken in je eigen gesprekken; die horen bij LibreChat zelf |
| `govchat-retention` | Ruimt oude gesprekken en bestanden op volgens het [bewaarbeleid](retention-policy.md) |
| `litellm` en `litellm-postgres` | De ene verbinding met een taalmodel. Sleutels en adressen van de aanbieder staan alleen hier |
| `librechat-permissions`, `librechat-seed-admin` | Eenmalige hulpjes bij het starten; ze stoppen daarna vanzelf |

In de kern praat LibreChat rechtstreeks met LiteLLM. Er draaien geen n8n, geen bridge, geen Tika, geen Qdrant en geen beheerpanelen.

## De profielen

Je kiest de profielen met `COMPOSE_PROFILES` in `.env`. Meerdere profielen scheid je met een komma.

| Profiel | Wat het start | Waarvoor |
| --- | --- | --- |
| *(leeg)* | Alleen de kern | Chatten met een taalmodel |
| `volledig` | Alles wat GovChat-NL tot nu toe altijd startte | De standaard in `.env.example` en voor bestaande installaties |
| `orkestrator` | n8n, de runners, de workflowbootstrap, het opruimen van n8n-logboeken en de bridge | De assistent met hulpmiddelen, de apps en het Beleidskompas |
| `tika` | Apache Tika | Tekst uit documenten halen |
| `openbesluitvorming` | Qdrant en de statistiekdienst | Zoeken en tellen in OpenBesluitvorming |
| `qdrant` | Alleen Qdrant | Voor onderdelen die een eigen Qdrant-collectie gebruiken |
| `wetten-index` | Qdrant en de dienst die elke nacht de [wettenindex](wettenindex.md) bijwerkt | Wetsartikelen vinden zonder de wet te kennen. Zit niet in `volledig`; voeg het zelf toe |
| `vector-sync` | Qdrant en de dienst die gevulde collecties [deelt tussen omgevingen](vectordatabases-synchroniseren.md) | Prod publiceert, dev haalt op. Zit niet in `volledig`; voeg het zelf toe |
| `librechat-beheer` | Het beheerpaneel van LibreChat | Beheer van LibreChat zelf |
| `govchat-admin` | Alleen GovChat Admin | De apps en het beheerpaneel van GovChat, zonder de rest van de volledige stack |

Welke functionaliteit welke profielen nodig heeft, staat in [Functionaliteiten](functionaliteiten.md).

GovChat Admin (`admin-overlay`) en de opt-in profielen die al bestonden, zoals `rag` en `admin`, werken zoals voorheen.

### Waarom een oude profielnaam alles meeneemt

Een `--profile` op de opdrachtregel vervangt `COMPOSE_PROFILES` uit `.env`. Veel beheerders starten de stack met `docker compose --profile admin-overlay up -d`. Om dat precies zo te laten werken, starten de profielnamen die al bestonden (`admin-overlay`, `admin`, `rag`, `document-library`, `document-library-watch`, `openbesluitvorming-ingest` en `openbesluitvorming-test`) de volledige stack mee. Wil je met GovChat Admin maar zonder de rest, zet dan de profielen in `.env` en laat `--profile` weg.

## Alleen de kern draaien

Zet in `.env`:

```sh
COMPOSE_PROFILES=
LIBRECHAT_CONFIG_PATH='./librechat.kern.yaml'
```

Start daarna zoals altijd met `docker compose up -d`, of in één keer zonder `.env` aan te passen met `make up-kern`.

`librechat.kern.yaml` is de LibreChat-configuratie voor de kern. Het heeft dezelfde modellen Luna, Terra en Sol als de volledige stack, maar ze wijzen rechtstreeks naar de LiteLLM-modellen `govchat-default`, `govchat-terra` en `govchat-sol` in plaats van naar de orkestrator. Die namen moeten in je LiteLLM-configuratie bestaan; in `litellm/config.yaml` staan ze al.

Zonder de juiste `LIBRECHAT_CONFIG_PATH` toont LibreChat de orkestrator, die in de kern niet draait. Je krijgt dan een foutmelding bij elke vraag.

Wil je de kern alleen even zien, zonder `.env`, taalmodel of sleutels? Gebruik dan `make demo`; zie [Demo zonder sleutels](demo.md).

## Iets aanzetten of uitzetten

1. Pas `COMPOSE_PROFILES` aan in `.env`.
2. Gebruik je de orkestrator, laat dan `LIBRECHAT_CONFIG_PATH` naar `./librechat.yaml` wijzen. Zonder orkestrator gebruik je `./librechat.kern.yaml`.
3. Draai `docker compose up -d`. Compose start wat erbij komt.
4. Compose laat containers van een profiel dat je uitzet gewoon doordraaien; ook `--remove-orphans` en `down` laten ze staan. Ruim ze op met `make opruimen-uitgezet`. Dat toont eerst welke containers bij een uitgezet profiel horen. Met `make opruimen-uitgezet UITVOEREN=ja` stopt en verwijdert het ze. Gegevens in volumes en in de datamap blijven staan.

Gebruik bij `make` dezelfde bestanden en profielen als bij het starten, bijvoorbeeld `make opruimen-uitgezet COMPOSE="docker compose --profile admin-overlay"`. Anders ziet het script GovChat Admin als uitgezet.

Dit is een instelling van de server, niet van de inhoud. Daarom staat ze alleen in `.env` en niet in GovChat Admin: het beheerpaneel kan geen containers starten of stoppen, en hoort dat ook niet te kunnen.

## Bijwerken van een bestaande installatie

De migratie `migraties/20261216-compose-profielen.sh` zet `COMPOSE_PROFILES='volledig'` in `.env` als die regel er nog niet staat. Staat hij er al, ook leeg, dan blijft je keuze staan. `make migraties FASE=voor-start` uit [Bijwerken](bijwerken.md) voert hem uit. Zie [Migraties](migraties.md).

Compose moet versie 2.20 of nieuwer zijn. De kern gebruikt `required: false` bij afhankelijkheden van onderdelen in een profiel; oudere versies kennen dat niet.

## Hoe we controleren dat het klopt

- `tests/test_kern_en_profielen.py` controleert zonder draaiende stack dat de kern precies de onderdelen hierboven start, dat `volledig` en elke oude profielnaam precies starten wat er vroeger startte, dat geen kernonderdeel verplicht afhangt van een profiel, en dat elk nieuw onderdeel in `docker-compose.yml` een profiel heeft of bewust tot de kern hoort.
- De end-to-end test `node tests/e2e/run.js kern` start alleen de kern, stelt een vraag en controleert dat het antwoord rechtstreeks via LiteLLM komt. Daarna controleert hij dat er voor n8n, de bridge, Tika, Qdrant, de statistiekdienst, de beheerpanelen en de detectieservice van Anonimiseren geen container bestaat. Deze test draait in CI bij elke PR (job *Kern zonder n8n en bridge*). Zie [de end-to-end tests](../tests/e2e/README.md).
