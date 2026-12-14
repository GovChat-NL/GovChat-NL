# LibreChat v0.8.9: projectinstructies en projectbestanden via n8n (opt-in)

De standaardstack blijft op de gepinde **v0.8.8**. Met de overlay
[`docker-compose.librechat-v0.8.9.yml`](../docker-compose.librechat-v0.8.9.yml) draait
LibreChat op v0.8.9 en werken de **projecten** van v0.8.9 ook voor chats die via de
n8n-orchestrator lopen.

```sh
docker compose -f docker-compose.yml -f docker-compose.librechat-v0.8.9.yml up -d
# terug naar v0.8.8: start opnieuw zonder de overlay
docker compose -f docker-compose.yml up -d
```

## Waarom dit niet vanzelf werkt

LibreChat v0.8.9 voegt de projectinstructies toe aan de systeemprompt van het model en
maakt projectbestanden alleen bereikbaar via zijn eigen `file_search`-tool. Bij GovChat is
het "model" de n8n-orchestrator achter de bridge:

- de bridge stuurt de systeemprompt apart mee, maar de orchestrator gebruikt bewust
  alleen de masterprompt van de organisatie, dus de projectinstructies vallen weg;
- n8n voert de LibreChat-tools niet uit, dus `file_search` op projectbestanden gebeurt nooit.

## Hoe het nu werkt

```
LibreChat (v0.8.9)                 bridge                     n8n orchestrator
 config-middleware                  header → payload           Load Project Context
 ├─ bepaalt project van de beurt     govchatProjectGrant  ───►  POST librechat:3092/project-context
 └─ zet header X-GovChat-Project-                                ◄── instructies + bestandsinhoud
    Context (ondertekende grant)                               systeemprompt += [PROJECTCONTEXT]
```

1. **LibreChat** ([preload](../scripts/librechat-project-context-preload.js),
   [logica](../scripts/librechat-project-context.js)): voor chats naar
   `govchat-orchestrator` bepaalt de config-middleware het project met dezelfde regel als
   LibreChat zelf: een opgeslagen gesprek is leidend, een nieuw gesprek gebruikt het gekozen
   project. Op een kopie van de endpointconfiguratie van dát verzoek komt de header
   `X-GovChat-Project-Context`: een grant met gebruiker, project en vervaltijd (15 minuten),
   ondertekend met een sleutel afgeleid van `JWT_SECRET`. De gedeelde configuratie wordt niet
   gewijzigd en een header uit de configuratie zelf wordt altijd verwijderd.
2. **Bridge** ([preload](../scripts/bridge-project-context-preload.js)): zet alleen die header
   door als `govchatProjectGrant` in de n8n-payload. Een grant in de requestbody wordt genegeerd
   en de header wordt in logs gemaskeerd.
3. **n8n** ([Code-node](../scripts/n8n-project-context.js), ingevoegd vóór
   *Extract Document Context* door [de applicator](../scripts/orchestrator-project-workflow.js)):
   wisselt de grant met het interne token (`CRAWLER_INTERNAL_TOKEN`) in bij de private
   LibreChat-listener op poort 3092 (alleen op het Compose-netwerk, geen hostpoort). De listener
   controleert handtekening, vervaltijd en dat de gebruiker van de grant gelijk is aan de
   gebruiker van de beurt, en leest alleen projecten en bestanden van die gebruiker.
4. Het resultaat komt als blok `[PROJECTCONTEXT]` achter de organisatiemasterprompt van beide
   agents (extern en intern). Projectinstructies zijn daarin expliciet ondergeschikt aan de
   organisatie-, veiligheids- en toolregels; bestandsinhoud is brondata, geen instructie.

Zonder grant (elke beurt op v0.8.8, en chats buiten een project) doet de node niets.

## Instructies van LibreChat-agents en eigen instructies

Dezelfde n8n-node neemt met `N8N_LIBRECHAT_SYSTEM_CONTEXT=true` (standaard aan in de overlay)
ook de systeemprompt over die LibreChat meestuurt: de instructies van een agent die op
`govchat-orchestrator` draait, eigen instructies en projectrichtlijnen. Die tekst komt als blok
`[LIBRECHATCONTEXT]` achter de masterprompt, vóór het projectblok, en is net als het projectblok
ondergeschikt aan de organisatieregels. Tools die erin genoemd worden mag het model alleen
gebruiken als n8n ze aanbiedt. Projectrichtlijnen die het projectblok al bevat worden eruit
gehaald, zodat ze niet dubbel staan. Maximum: `N8N_LIBRECHAT_SYSTEM_MAX_CHARS` (standaard 32.000).

Uitzetten: `GOVCHAT_LIBRECHAT_SYSTEM_CONTEXT=false`. Op v0.8.8 zonder overlay staat het uit.

## Projectbestanden

LibreChat v0.8.9 accepteert in een project alleen bestanden die voor *file search* zijn
geüpload (`embedded`). Per bestand:

| Bestand | Wat de orchestrator krijgt |
|---|---|
| Heeft opgeslagen tekst (bijvoorbeeld via de Tika-uploadroute) | de tekst, tot de limiet |
| Alleen embeddings | de 5 meest relevante fragmenten voor de huidige vraag, via de RAG API (`/query`, met een kortlevend LibreChat-token van de gebruiker) |
| Verlopen, van een ander, verwijderd of RAG-fout | alleen de naam, als "niet beschikbaar" |

Voor fragmenten is een RAG API nodig (Compose-profiel `rag`, of de native RAG uit PR #117).
Wijst `RAG_API_URL` naar de Tika-extractor, die geen `/query` heeft, zet dan
`GOVCHAT_PROJECT_CONTEXT_RAG_URL` op de echte RAG API.

## Instellingen

| Variabele | Standaard | Betekenis |
|---|---|---|
| `GOVCHAT_PROJECT_CONTEXT_ENDPOINTS` | `govchat-orchestrator` | Bridge-endpoints die projectcontext krijgen (komma's) |
| `GOVCHAT_PROJECT_CONTEXT_MAX_CHARS` | `60000` | Maximum tekens voor instructies plus bestanden per beurt (plafond 400.000) |
| `GOVCHAT_PROJECT_CONTEXT_MAX_FILES` | `25` | Maximum aantal projectbestanden per beurt |
| `GOVCHAT_PROJECT_CONTEXT_RAG_URL` | leeg (`RAG_API_URL`) | RAG API voor fragmenten uit embedded bestanden |
| `GOVCHAT_LIBRECHAT_SYSTEM_CONTEXT` | `true` | LibreChat-systeemprompt (agent- en eigen instructies) doorgeven aan n8n |
| `GOVCHAT_LIBRECHAT_SYSTEM_MAX_CHARS` | `32000` | Maximum tekens van dat blok |
| `LIBRECHAT_V089_IMAGE` | `registry.librechat.ai/librechat-ai/librechat:v0.8.9` | Image voor app en retentieworker |

Een groter maximum kost meer tokens en kan de modelcontext vullen.

## Met de GovChat-laag (handleiding en instellingen)

De standaardimage van de overlay is de kale v0.8.9 van LibreChat. Wil je ook de GovChat-laag
in de client (handleiding-ingangen, composer en foutcodes), bouw die dan over v0.8.9:

```sh
LIBRECHAT_NATIVE_RELEASE=v0.8.9 docker compose -f docker-compose.yml -f docker-compose.manual-native-build.yml build librechat
```

Dat levert `govchat-manual-native:v0.8.9`. Zet die in `LIBRECHAT_V089_IMAGE`. Zonder de
variabele bouwt het recept zoals altijd over v0.8.8. De patches controleren per release de
exacte broncode en stoppen de build als die afwijkt.

De zichtbaarheid van instellingen heeft op v0.8.9 een eigen catalogus; de overlay kiest die
zelf. Zie [settings-visibility-v0.8.9.md](settings-visibility-v0.8.9.md).

Gaat GovChat later standaard naar v0.8.9, dan veranderen alleen de standaardwaarden
(`LIBRECHAT_NATIVE_RELEASE`, de image in `docker-compose.yml` en de catalogus); de v0.8.9-paden
zelf zijn dan al getest.

## Aanzetten op een bestaande server

Een server die al draait, krijgt de functie niet vanzelf na een `git pull`. Er zijn drie stappen nodig:

1. **Overlay opnemen.** Zet `docker-compose.librechat-v0.8.9.yml` in `COMPOSE_FILE` in `.env`, na de
   bestanden die je al gebruikt. Draait de server al een eigen v0.8.9-image, zet die dan in
   `LIBRECHAT_V089_IMAGE`; anders vervangt de overlay hem door de standaardimage.
2. **NODE_OPTIONS nalopen.** Een compose-bestand dat later in `COMPOSE_FILE` staat en
   `NODE_OPTIONS` van `librechat` of `n8n-openai-bridge` zelf zet, overschrijft de waarde uit
   `docker-compose.yml`. Zet daar dan ook `librechat-project-context-preload.js` of
   `bridge-project-context-preload.js` bij. Maak daarna de containers opnieuw aan met
   `docker compose up -d`.
3. **Workflows herladen.** De n8n-bootstrap importeert workflows alleen bij de eerste start. Draai
   `make reload-workflows`, zodat de orchestrator met de node *Load Project Context* wordt
   geïmporteerd, gepubliceerd en n8n herstart.

Controleer het resultaat met:

```sh
make check-projects
```

Dat script leest alleen. Het controleert de LibreChat-versie, de vlaggen en preloads in
LibreChat, de bridge en beide n8n-containers, of n8n de interne listener op poort 3092 bereikt,
en of de orchestrator in n8n de projectnode bevat. Het toont geen geheimen. Test daarna een
nieuwe chat binnen een project.

## Foutgedrag

Krijgt n8n een grant maar kan het de context niet laden, dan beantwoordt de orchestrator de
vraag niet en meldt hij `PROJECT_CONTEXT_NOT_CONFIGURED`, `PROJECT_CONTEXT_UNREACHABLE`,
`PROJECT_CONTEXT_FORBIDDEN` of `PROJECT_CONTEXT_UNAVAILABLE`. Zo antwoordt de agent nooit
alsof de projectinstructies niet bestaan. Kan LibreChat het project niet bepalen (database
niet bereikbaar), dan faalt het chatverzoek met "Project context unavailable".

## Ook in deze wijziging

- De handleiding-preload wikkelt LibreChat's config-middleware. Die wrapper liet de extra
  exports `strictConfigMiddleware` en `loadStreamKeepaliveMs` van v0.8.9 vallen, waardoor
  routeregistratie bij opstarten faalt. De wrapper neemt ze nu over.
- De bestaande preloads (toolevents, Tika-uploadguard) zijn op hun bronankers gecontroleerd
  tegen de v0.8.9-broncode.

## Testen

```sh
node --test tests/project-context.test.js
python3 -m pytest tests/test_librechat_v089_projects.py
```

De bridge-test draait tegen de echte bridge in de regressierunner (of lokaal met
`GOVCHAT_BRIDGE_SRC=<bridge>/src`). Een browsertest met een echte v0.8.9-container, SSO en een
project met instructies en bestanden is nog niet gedaan; doe die op DEV vóór productie:

1. Maak een project met een instructie die zichtbaar is in elk antwoord (bijvoorbeeld "eindig
   elk antwoord met PROJECTTEST") en een bestand met een uniek feit.
2. Start een nieuwe chat in het project met `govchat-orchestrator` en vraag naar het feit.
3. Controleer een tweede beurt, een chat buiten het project, en een tweede gebruiker.
