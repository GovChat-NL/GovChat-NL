# Serverspecifieke instellingen: één vaste plek

Een server heeft instellingen die alleen voor die server gelden: geheimen, adressen, welke onderdelen aan staan, geheugengrenzen. Die horen niet in de gevolgde bestanden van de repository. Staan ze daar toch, dan raak je ze kwijt bij een update, of blokkeert een update omdat de werkmap niet schoon is. En als elke server de stack met een eigen lijst Compose-bestanden start, draait een `docker compose`-commando met de hand soms met een andere configuratie dan de stack zelf.

Daarom geldt deze afspraak.

## Drie plekken, niet meer

| Wat | Waar |
|---|---|
| Geheimen, adressen en alle instellingen die als variabele bestaan | `.env` (genegeerd door Git) |
| Compose-instellingen die niet als variabele bestaan, zoals een extra volume (geheugengrenzen staan in `.env` als `GOVCHAT_MEM_<DIENST>`) | `docker-compose.local.yml` (genegeerd door Git) |
| Welke Compose-bestanden deze server gebruikt | `COMPOSE_FILE` in `.env` |

Gevolgde bestanden (zoals `docker-compose.yml` of een script) pas je op een server nooit aan. Heb je iets nodig wat zo niet kan, maak dan een pull request.

## De lijst met Compose-bestanden vastleggen

Zet in `.env` alle bestanden die de server gebruikt, in volgorde, met `docker-compose.local.yml` als laatste:

```sh
COMPOSE_FILE=docker-compose.yml:docker-compose.override.yml:docker-compose.projects-rag.yml:docker-compose.local.yml
```

Compose leest `COMPOSE_FILE` zelf uit `.env`. Elk commando gebruikt daarmee dezelfde lijst: `docker compose up -d`, `docker compose logs n8n`, `make reload-workflows` en de controlescripts. Je hoeft nergens meer `-f` te typen. Gebruik je toch `-f`, dan geldt alleen wat je opgeeft. Doe dat daarom alleen voor een eenmalige test.

Op Windows is het scheidingsteken `;`. Je kunt het vastzetten met `COMPOSE_PATH_SEPARATOR` in `.env`.

Een voorbeeld van een overlay staat in [`docker-compose.local.example.yml`](../docker-compose.local.example.yml). Kopieer het naar `docker-compose.local.yml` en pas het aan.

## Controleren

```sh
make check-compose-files
# of: python3 scripts/check-compose-files.py
```

De controle wijzigt niets en toont alleen bestands- en dienstnamen, nooit waarden uit `.env`. Ze meldt:

- welke Compose-bestanden gelden;
- als `docker-compose.local.yml` bestaat maar niet (als laatste) in `COMPOSE_FILE` staat;
- als een bestand in `COMPOSE_FILE` niet bestaat;
- elk gevolgd bestand met een lokale wijziging;
- elke draaiende container die met een andere lijst bestanden is gestart dan de huidige.

Draai de controle voor en na elke update. Een melding over een draaiende container betekent meestal dat iemand de stack ooit met een andere `-f`-lijst heeft gestart. Start die dienst dan opnieuw met `docker compose up -d <dienst>`.

## Overstappen vanaf een server met lokale wijzigingen

1. Maak een back-up van `.env` en van de gewijzigde bestanden (`git diff > ~/lokale-wijzigingen.patch`).
2. Bepaal per wijziging waar hij hoort: als variabele in `.env`, in `docker-compose.local.yml`, of als pull request in de repository.
3. Zet `COMPOSE_FILE` in `.env` met de lijst die de stack nu echt gebruikt. Die vind je in het label `com.docker.compose.project.config_files` van een draaiende container (`docker inspect librechat --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}'`).
4. Controleer met `docker compose config --quiet` en `make check-compose-files`.
5. Zet de gevolgde bestanden pas terug naar de versie uit Git als alle wijzigingen een nieuwe plek hebben.

## Instellen in het beheerpaneel

Deze afspraak gaat over hoe Compose de stack start. Dat gebeurt vóór het beheerpaneel draait, dus dit is alleen via `.env` en de overlay in te stellen, niet via GovChat Admin.
