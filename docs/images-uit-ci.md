# Images uit CI gebruiken in plaats van op de server bouwen

GovChat-NL bouwt een aantal images zelf: het beheerpaneel, de opruimer van de n8n-logs, de diensten voor OpenBesluitvorming, de kennisbank, de documentverwerking en de aangepaste LibreChat-image met de handleiding. Standaard bouwt Compose die op de server (`docker compose up --build`).

Dat heeft twee nadelen. Het image op de server is niet precies te herleiden: twee servers die dezelfde commit bouwen, kunnen toch iets anders krijgen, bijvoorbeeld door een nieuwere basislaag. En wat op de ontwikkelserver is getest, is niet bit voor bit wat op productie komt.

Daarom bouwt CI deze images ook zelf, en kun je op de server het image uit de registry gebruiken.

## Wat CI bouwt

De workflow **Build and push Docker images** (`.github/workflows/build.yml`) draait bij elke push naar `dev` en `main`, en met de hand. Hij bouwt deze images en zet ze in de GitHub Container Registry onder `ghcr.io/govchat-nl/govchat-nl-<naam>`:

| Naam | Onderdeel | Variabele |
|---|---|---|
| `admin` | GovChat Admin (`govchat-overlay-admin`) | `GOVCHAT_OVERLAY_ADMIN_IMAGE` |
| `n8n-log-pruner` | Opruimen van de n8n-logs | `GOVCHAT_N8N_LOG_PRUNER_IMAGE` |
| `openbesluitvorming-statistics` | Statistieken over OpenBesluitvorming | `GOVCHAT_OBV_STATISTICS_IMAGE` |
| `openbesluitvorming-ingest` | Inlezen van OpenBesluitvorming | `GOVCHAT_OBV_INGEST_IMAGE` |
| `document-library` | Kennisbank | `GOVCHAT_DOCUMENT_LIBRARY_IMAGE` |
| `document-extractor` | Tekst uit geüploade documenten | `GOVCHAT_DOCUMENT_EXTRACTOR_IMAGE` |
| `tika-nl` | Tika voor uploads | `GOVCHAT_UPLOAD_TIKA_IMAGE` |
| `librechat-native-v0.8.8` en `librechat-native-v0.8.9` | LibreChat met de handleiding | `LIBRECHAT_V089_IMAGE` (voor v0.8.9) |

Elk image krijgt drie labels: de volledige commit, de branch (`dev` of `main`) en op `main` ook `latest`. Gebruik op een server nooit een label, maar altijd de **digest**: een label kan later naar een ander image wijzen, een digest niet.

De bridge (`n8n-openai-bridge`) staat in een eigen repository en valt hier buiten. Compose bouwt hem uit een vaste commit (zie [releases.md](releases.md#vastgepinde-images)); een eigen image zet je met `N8N_OPENAI_BRIDGE_IMAGE`.

## De digests van een commit

Na het bouwen maakt de workflow het artifact `image-digests-<commit>` met het bestand `image-digests.json`. Daarin staat per image de volledige verwijzing in de vorm `ghcr.io/…@sha256:…`. Je vindt het artifact onderaan de run van de workflow op GitHub, onder **Artifacts**. Het blijft 90 dagen bewaard. De samenvatting van elke bouwstap toont de digest ook.

## Op de server gebruiken

1. Zoek de run van de workflow voor de commit die je wilt uitrollen, en open `image-digests.json`.
2. Zet in `.env` per image de verwijzing met digest, bijvoorbeeld:

   ```sh
   GOVCHAT_OVERLAY_ADMIN_IMAGE='ghcr.io/govchat-nl/govchat-nl-admin@sha256:<digest>'
   ```

3. Haal de images op en start zonder te bouwen:

   ```sh
   docker compose … pull govchat-overlay-admin
   docker compose … up -d --no-build
   ```

Laat je een variabele leeg, dan gebruikt Compose het lokaal gebouwde image zoals voorheen. Je kunt dus per onderdeel overstappen.

Is het pakket in de registry niet openbaar, log dan eerst op de server in bij `ghcr.io` met een token dat alleen pakketten mag lezen.

## Waarom alleen bij een push

De workflow draait niet bij pull requests. Zo komt code die nog niet is beoordeeld nooit bij het recht om naar de registry te schrijven. De bouwstappen hebben alleen `packages: write`, en de stap die de digests verzamelt alleen `packages: read`.

## Instellen in het beheerpaneel

Deze variabelen leest Compose bij het starten van de containers, dus vóór het beheerpaneel draait. Ze zijn daarom alleen via `.env` in te stellen, niet via GovChat Admin.
