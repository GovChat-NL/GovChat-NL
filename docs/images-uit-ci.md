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
| `wetten-index` | Index op artikelniveau van de wet- en regelgeving ([wetten-opzoeken.md](wetten-opzoeken.md)) | `GOVCHAT_WETTEN_INDEX_IMAGE` |
| `vector-sync` | Gevulde vectorcollecties delen tussen omgevingen ([vectordatabases-synchroniseren.md](vectordatabases-synchroniseren.md)) | `GOVCHAT_VECTOR_SYNC_IMAGE` |
| `document-library` | Kennisbank | `GOVCHAT_DOCUMENT_LIBRARY_IMAGE` |
| `document-extractor` | Tekst uit geüploade documenten | `GOVCHAT_DOCUMENT_EXTRACTOR_IMAGE` |
| `tika-nl` | Tika voor uploads | `GOVCHAT_UPLOAD_TIKA_IMAGE` |
| `librechat-native-v0.8.8`, `librechat-native-v0.8.9` en `librechat-native-v0.9.0-rc1` | LibreChat met de handleiding | `LIBRECHAT_V089_IMAGE` (voor v0.8.9), `LIBRECHAT_V090RC1_IMAGE` (voor v0.9.0-rc1) |
| `bestanden` | De bestanden uit de repository voor de Helm-chart ([kubernetes.md](kubernetes.md)) | `govchatImages.digests.bestanden` in de chart |

Elk image krijgt drie labels: de volledige commit, de branch (`dev` of `main`) en op `main` ook `latest`. Gebruik op een server nooit een label, maar altijd de **digest**: een label kan later naar een ander image wijzen, een digest niet.

De bridge (`n8n-openai-bridge`) staat in een eigen repository en valt hier buiten. Compose bouwt hem uit een vaste commit (zie [releases.md](releases.md#vastgepinde-images)); een eigen image zet je met `N8N_OPENAI_BRIDGE_IMAGE`.

## De digests van een commit

Na het bouwen maakt de workflow het artifact `image-digests-<commit>` met het bestand `image-digests.json`. Daarin staat per image de volledige verwijzing in de vorm `ghcr.io/…@sha256:…`. Je vindt het artifact onderaan de run van de workflow op GitHub, onder **Artifacts**. Het blijft 90 dagen bewaard. De samenvatting van elke bouwstap toont de digest ook.

## Handtekening, herkomst en SBOM

Bij elk image dat CI bouwt, zet de workflow drie dingen in de registry, naast het image zelf:

- **Een handtekening.** CI ondertekent de digest met [cosign](https://docs.sigstore.dev/cosign/), zonder eigen sleutel. GitHub geeft de workflow een kortlevend certificaat van [Sigstore](https://www.sigstore.dev/) waarin staat welke workflow, in welke repository en op welke branch het image maakte. Er is dus geen geheime sleutel die kan lekken of die je moet vervangen. De handtekening staat in het openbare transparantielog van Sigstore, zodat achteraf te zien is wanneer welk image is ondertekend.
- **Een herkomstverklaring** (SLSA-provenance). Die zegt van welke commit en met welke workflowrun het image is gebouwd. Ook die is ondertekend.
- **Een SBOM** (software bill of materials) in het formaat CycloneDX: de lijst van alle pakketten in het image, met hun versie. Ook die is ondertekend. Een losse kopie staat bij de run als artifact `sbom-<naam>-<commit>`.

Daarna scant CI de SBOM met [Grype](https://github.com/anchore/grype) op bekende kwetsbaarheden. De uitkomst staat op GitHub onder **Security → Code scanning**, per image in de categorie `image-<naam>`. De scan houdt het image niet tegen: het staat dan al in de registry, en een nieuwe kwetsbaarheid in een basislaag mag een fix niet ophouden. Omdat er elke dag kwetsbaarheden bekend worden, scant de workflow **Images scannen** (`.github/workflows/images-scannen.yml`) elke maandag de images van `main` opnieuw.

Op elke PR maakt de workflow **Images bouwen** dezelfde SBOM van het lokaal gebouwde image en controleert dat die geldig is en niet groter dan de 16 MB die ondertekenen toestaat. Zo blijkt een probleem vóór de merge.

### Zelf controleren

Je controleert alle images van een commit met één commando, vanuit de repository:

```sh
make images-controleren DIGESTS=image-digests.json
```

Daarvoor heb je [cosign](https://docs.sigstore.dev/cosign/system_config/installation/) en de [GitHub CLI](https://cli.github.com/) (`gh`, ingelogd met `gh auth login`) nodig. Is het pakket in de registry niet openbaar, log dan ook in bij `ghcr.io` (zie hieronder). Per image zie je `OK` of `FOUT` met de reden. Een image telt alleen als het ondertekend is door `build.yml` in `GovChat-NL/GovChat-NL`, op `dev` of `main`. Een handmatige run vanaf een andere branch telt dus niet.

Eén image controleer je zo:

```sh
python3 scripts/controleer-images.py controleer --image 'ghcr.io/govchat-nl/govchat-nl-admin@sha256:<digest>'
```

Het script doet hetzelfde als deze losse commando's, die je ook zonder de repository kunt gebruiken:

```sh
IMAGE='ghcr.io/govchat-nl/govchat-nl-admin@sha256:<digest>'
cosign verify "$IMAGE" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp '^https://github\.com/GovChat-NL/GovChat-NL/\.github/workflows/build\.yml@refs/heads/(dev|main)$'
gh attestation verify "oci://$IMAGE" --repo GovChat-NL/GovChat-NL \
  --signer-workflow GovChat-NL/GovChat-NL/.github/workflows/build.yml
gh attestation verify "oci://$IMAGE" --repo GovChat-NL/GovChat-NL \
  --signer-workflow GovChat-NL/GovChat-NL/.github/workflows/build.yml \
  --predicate-type https://cyclonedx.org/bom
```

Bij een genummerde release controleert de workflow **Release** dit voor elk image van de releasecommit, voordat hij de tag maakt. De digests en de SBOM's komen als bijlage bij de release (zie [releases.md](releases.md)).

## Op de server gebruiken

1. Zoek de run van de workflow voor de commit die je wilt uitrollen, en open `image-digests.json`. Bij een genummerde release staat het bestand ook bij de release. Controleer de images eerst met `make images-controleren DIGESTS=image-digests.json`.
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

De workflow draait niet bij pull requests. Zo komt code die nog niet is beoordeeld nooit bij het recht om naar de registry te schrijven of om namens de workflow te ondertekenen. De bouwstappen hebben `packages: write`, en voor het ondertekenen `id-token: write` en `attestations: write`; voor de scan `security-events: write`. De stap die de digests verzamelt heeft alleen `packages: read`.

## Instellen in het beheerpaneel

Deze variabelen leest Compose bij het starten van de containers, dus vóór het beheerpaneel draait. Ze zijn daarom alleen via `.env` in te stellen, niet via GovChat Admin.
