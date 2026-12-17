# Vectordatabases synchroniseren tussen omgevingen

Met de dienst `vector-sync` vult alleen productie een Qdrant-collectie, en krijgen andere omgevingen (zoals de ontwikkelserver) een kopie. Productie zet de collectie regelmatig als release in een private GitHub-repository. De ontwikkelserver haalt de nieuwste release op, controleert hem en neemt hem pas in gebruik als alles klopt.

Zo hoeft de ontwikkelserver niet zelf te ingesten. Dat scheelt embeddingkosten en belasting van de bron, en dev zoekt in dezelfde gegevens als prod.

## Hoe het werkt

**Publiceren (prod, `VECTOR_SYNC_MODE=publish`).**

1. Op het ingestelde moment, of met de knop in het beheerpaneel, wacht de dienst tot de OpenBesluitvorming-ingest niet bezig is. Hij gebruikt dezelfde lock als de ingest (`worker.lock`).
2. Per collectie in `VECTOR_SYNC_COLLECTIONS` maakt hij een snapshot in Qdrant en knipt die in delen van 1,9 GiB. GitHub staat per bestand maximaal 2 GiB toe, maar heeft geen grens voor de hele release. Een collectie van 6 GB wordt zo vier delen.
3. Hij neemt een verkleinde kopie van de OBV-ingeststatus mee: alleen de runs van de gedeelde collecties, de verversgeneraties en per document de status. Geen ruwe pagina's, records of foutmeldingen. Daarnaast de metadatacatalogus. Met die twee bestanden werken de OBV-statistieken op dev precies als op prod.
4. Hij schrijft een `manifest.json` met per deel de grootte en SHA-256, het aantal punten, de vectorconfiguratie en de Qdrant-versie.
5. Hij zet alles als concept-release in de repository en publiceert de release pas als elk bestand is geüpload. Oude releases boven `VECTOR_SYNC_KEEP_RELEASES` worden verwijderd.

**Ophalen (dev, `VECTOR_SYNC_MODE=pull`).**

1. De dienst kiest de nieuwste release, of de release uit `VECTOR_SYNC_PIN_TAG`. Is die al actief, dan doet hij niets.
2. Hij controleert vooraf de Qdrant-versie (gelijke hoofd- en subversie), de vrije ruimte en of er niets wordt overschreven.
3. Hij downloadt de delen een voor een, controleert van elk deel grootte en SHA-256 en voegt ze samen.
4. Hij zet de snapshot terug als **nieuwe** collectie, bijvoorbeeld `limburg_full_20261111__20261217t030000z`, en vergelijkt het aantal punten en de vectorconfiguratie met het manifest. Klopt iets niet, dan verwijdert hij de nieuwe collectie en blijft alles zoals het was.
5. Hij zet de verkleinde ingeststatus in het statusvolume.
6. Pas dan zet hij in een keer de **alias** om. De alias heeft de oorspronkelijke naam (`limburg_full_20261111`). De zoektool en de statistiekdienst gebruiken die naam al, dus daar verandert niets.
7. De vorige collectie blijft bewaard als terugvaloptie (`VECTOR_SYNC_KEEP_COLLECTIONS`, standaard 1). Oudere versies worden verwijderd.

## Wat wel en niet gedeeld wordt

- Alleen de collecties die je in `VECTOR_SYNC_COLLECTIONS` noemt. Deel alleen collecties met openbare brondata, zoals OpenBesluitvorming of de wettenindex.
- De documentenbibliotheek bevat eigen documenten van de organisatie. Neem die alleen op na een bewuste afweging, en alleen in een private repository.
- Bestanden en projecten van gebruikers (pgvector) gaan nooit mee. De dienst kan daar niet bij.
- Het manifest bevat geen servernamen, adressen of geheimen.

## Voorbereiding

1. Maak een **private** repository aan, bij voorkeur onder de organisatie en niet onder een persoonlijk account. Geef hem minstens één commit, bijvoorbeeld een README: GitHub maakt geen releases in een lege repository.
2. Maak twee fine-grained tokens die alleen deze repository mogen gebruiken:
   - voor prod: **Contents: lezen en schrijven**;
   - voor dev: **Contents: alleen lezen**.
3. Zorg dat beide servers `api.github.com`, `uploads.github.com` en `objects.githubusercontent.com` kunnen bereiken.
4. Vul `VECTOR_SYNC_API_TOKEN` met `scripts/migrate-function-tokens.sh`. Dat token gebruikt het beheerpaneel om de dienst aan te spreken.

## Prod inrichten

Zet in `.env`:

```sh
COMPOSE_PROFILES='volledig,vector-sync'   # voeg vector-sync toe aan wat er al staat
VECTOR_SYNC_MODE='publish'
VECTOR_SYNC_REPO='organisatie/vectoren'
VECTOR_SYNC_GITHUB_TOKEN='...'             # token met schrijfrechten
VECTOR_SYNC_COLLECTIONS='limburg_full_20261111'
VECTOR_SYNC_SCHEDULE='weekly'
VECTOR_SYNC_HOUR='6'
VECTOR_SYNC_WEEKDAY='7'
VECTOR_SYNC_EMBEDDING_LABEL='text-embedding-3-large, 3072 dimensies'
```

Start de dienst met `docker compose up -d vector-sync` en herstart het beheerpaneel. Kies het uur na de nachtelijke ingest. Loopt de ingest nog, dan probeert de dienst het een uur later opnieuw.

De eerste release maak je met **GovChat Admin → Vectordatabases → Nu publiceren**, of op de server met:

```sh
docker compose exec vector-sync python /app/vector_sync.py publish
```

## Dev inrichten

Zet in `.env`:

```sh
COMPOSE_PROFILES='volledig,vector-sync'
VECTOR_SYNC_MODE='pull'
VECTOR_SYNC_REPO='organisatie/vectoren'
VECTOR_SYNC_GITHUB_TOKEN='...'             # token met alleen leesrechten
VECTOR_SYNC_STATE_ACCESS='rw'
VECTOR_SYNC_SCHEDULE='daily'
VECTOR_SYNC_HOUR='8'
VECTOR_SYNC_REPLACE_EXISTING='true'         # alleen voor de eerste keer
```

Draai op dev geen eigen OpenBesluitvorming-ingest meer voor dezelfde collectie: die zou in de gedeelde kopie gaan schrijven. Laat de dienst `openbesluitvorming-ingest` en de nachtelijke OBV-run daar uit.

Heeft dev al een eigen collectie met dezelfde naam, of een eigen ingeststatus, dan weigert de dienst die te overschrijven. Met `VECTOR_SYNC_REPLACE_EXISTING='true'` vervangt hij de collectie eenmalig door de gedeelde versie. De eigen ingeststatus zet hij opzij in de map `vector-sync-opzij-<tijd>` in het statusvolume. Zet de waarde daarna terug op `false`.

Dev moet voor zoekvragen hetzelfde embeddingmodel gebruiken als prod (bij OpenBesluitvorming `text-embedding-3-large` met 3072 dimensies, via LiteLLM). Anders vindt de zoektool niets zinnigs.

## Schijfruimte

Reken bij een collectie van 6 GB op:

| Waar | Prod | Dev |
| --- | --- | --- |
| Qdrant-snapshotmap (`qdrant-snapshot-cache`) | 6 GB tijdens het publiceren | niets |
| Werkmap (`vector-sync-work`) | 6 GB tijdens het publiceren | 6 GB tijdens het ophalen |
| Qdrant-opslag | niets extra | de nieuwe collectie naast de huidige, plus de bewaarde vorige versie |

De dienst controleert vooraf of de werkmap genoeg ruimte heeft. De ruimte van Qdrant zelf kan hij niet zien.

## In het beheerpaneel

**GovChat Admin → Kennis en bronnen → Vectordatabases** toont de rol van de server, de laatste ronde en, op dev, welke collectie actief is en welke als terugval bewaard blijft. Daar start je ook een ronde met de hand en stel je het schema in.

![De pagina Vectordatabases op de ontwikkelserver](img/vectordatabases-dev.png)

## Terug naar de vorige versie

Ziet de nieuwe versie er op dev niet goed uit, kies dan **Vectordatabases → Terug naar vorige versie**. De alias wijst dan weer naar de vorige collectie, en de vorige ingeststatus komt terug. Kies daarna eventueel een vaste release met **Vaste release** zodat de volgende ronde niet meteen weer de nieuwste ophaalt.

## Instellingen

| Variabele | Standaard | In het beheerpaneel | Betekenis |
| --- | --- | --- | --- |
| `VECTOR_SYNC_MODE` | `off` | nee | `publish` op prod, `pull` op dev |
| `VECTOR_SYNC_REPO` | leeg | nee | Private repository als `eigenaar/naam` |
| `VECTOR_SYNC_GITHUB_TOKEN` | leeg | nee | Fine-grained token voor alleen die repository |
| `VECTOR_SYNC_COLLECTIONS` | leeg | nee | Prod: collecties die gedeeld worden, met komma's |
| `VECTOR_SYNC_STATE_ACCESS` | `ro` | nee | Dev: `rw` om de ingeststatus te mogen schrijven |
| `VECTOR_SYNC_REPLACE_EXISTING` | `false` | nee | Dev, eenmalig: bestaande collectie en ingeststatus vervangen |
| `VECTOR_SYNC_SCHEDULE` | `off` | ja | `off`, `daily` of `weekly` |
| `VECTOR_SYNC_HOUR` | `5` | ja | Uur van de ronde (0 tot en met 23) |
| `VECTOR_SYNC_WEEKDAY` | `7` | ja | Dag bij `weekly`: 1 is maandag, 7 is zondag |
| `VECTOR_SYNC_KEEP_RELEASES` | `4` | ja | Prod: aantal releases dat in de repository blijft |
| `VECTOR_SYNC_KEEP_COLLECTIONS` | `1` | ja | Dev: aantal vorige collecties als terugval |
| `VECTOR_SYNC_PIN_TAG` | leeg | ja | Dev: een vaste release in plaats van de nieuwste |
| `VECTOR_SYNC_TAG_PREFIX` | `vectoren` | nee | Begin van de releasenaam; gelijk op prod en dev |
| `VECTOR_SYNC_EMBEDDING_LABEL` | leeg | nee | Vrije omschrijving van het embeddingmodel in het manifest |
| `VECTOR_SYNC_API_TOKEN` | leeg | nee | Token tussen beheerpaneel en dienst (zie [interne tokens](interne-tokens.md)) |
| `VECTOR_SYNC_URL` | `http://vector-sync:8093` | nee | Adres van de dienst voor het beheerpaneel |
| `GOVCHAT_VECTOR_SYNC_IMAGE` | leeg | nee | Een image uit CI in plaats van lokaal bouwen ([images uit CI](images-uit-ci.md)) |

Wat je in het beheerpaneel opslaat, gaat voor de waarde uit `.env`. **Terug naar de serverinstellingen** haalt de paneelwaarden weg. Rol, repository, token en collecties staan bewust alleen in `.env`: ze bepalen welke gegevens de server verlaten, en het token is een geheim.

## Beveiliging

- Hashes vangen beschadiging af, geen vervalsing. Wie schrijfrechten op de repository heeft, kan bepalen welke gegevens dev inlaadt. Houd die groep klein en gebruik voor dev een token met alleen leesrechten.
- Het token gaat alleen naar `api.github.com` en `uploads.github.com`. Bij het downloaden volgt de dienst de doorverwijzing van GitHub zonder het token mee te sturen.
- Wordt een document op prod verwijderd, bijvoorbeeld na een verzoek, dan verdwijnt het op dev bij de volgende ronde. In de repository blijft het hooguit zo lang staan als de oudste bewaarde release.
- De dienst draait zonder rechten (gebruiker 10001, alleen-lezen bestandssysteem, geen hostpoort) en gebruikt alleen de standaardbibliotheek van Python.

## Problemen oplossen

| Melding | Wat te doen |
| --- | --- |
| De OBV-ingest is bezig | Niets; de dienst probeert het een uur later opnieuw. |
| GitHub gaf status 401, 403 of 404 | Controleer het token, de rechten (Contents) en de naam van de repository. Bij een lege repository: voeg een README toe. |
| Qdrant-versie verschilt | Zet Qdrant op prod en dev op dezelfde versie (zie `docker-compose.yml`). |
| … bestaat hier als gewone collectie | Eenmalig `VECTOR_SYNC_REPLACE_EXISTING='true'` op dev. |
| De OBV-statusmap bevat een eigen ingeststatus | Idem. |
| Te weinig vrije ruimte in de werkmap | Maak ruimte vrij op het volume `vector-sync-work`. |
| Deel … is beschadigd | Probeer het opnieuw; blijft het, publiceer op prod een nieuwe release. |

De dienst logt elke ronde als JSON-regel: `docker compose logs vector-sync`.

## Verwant

- [OpenBesluitvorming: overdracht](openbesluitvorming-transfer.md) is iets anders: een eenmalige verhuizing naar een lege server die daarna zelf verder ingest.
- [Kern en profielen](kern-en-profielen.md) legt uit hoe je het profiel `vector-sync` aanzet.
