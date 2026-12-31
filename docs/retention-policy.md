# Bewaartermijnen van gegevens in GovChat-NL

GovChat-NL verwijdert gegevens automatisch na een ingestelde termijn. Dat gebeurt met eigen code en configuratie in deze repository; de broncode van LibreChat wordt niet aangepast. Een aparte container, `govchat-retention`, draait een opruimtaak op hetzelfde vastgezette LibreChat-image als de webomgeving, zonder zelf een webserver te starten. De taak gebruikt de eigen datamodellen, configuratie en bestandsopslag van LibreChat en ruimt op via de toepassing, met een vergrendeling in MongoDB zodat er nooit twee opruimrondes tegelijk lopen. Er worden geen records rechtstreeks uit de database gewist. De taak draait standaard elke 60 minuten en kan veilig opnieuw worden uitgevoerd.

## Bewaartermijnen instellen

| Gegevens | Standaard | Instelling | Wat telt als leeftijd en hoe wordt verwijderd |
| --- | ---: | --- | --- |
| Gesprekken en berichten | 720 uur (30 dagen) | `GOVCHAT_CHAT_RETENTION_HOURS` | Het moment van het laatste bericht; een gesprek zonder berichten telt vanaf het aanmaken. De opruimtaak gebruikt de verwijderfunctie van LibreChat, zodat ook de berichten, vervolgberichten, toegangsrechten en bijbehorende bestanden verdwijnen. De grens ligt één opruimronde eerder, als veiligheidsmarge. |
| Bestanden die gebruikers uploaden | 30 dagen | `GOVCHAT_UPLOAD_RETENTION_DAYS` | Het moment waarop het bestand is geregistreerd. Een verlopen bestand wordt eerst uit de opslag verwijderd en daarna uit MongoDB, zodat lokale opslag en andere ingestelde opslag elk hun eigen verwijdermethode gebruiken. De grens ligt één opruimronde eerder. |
| Prompts in de promptbibliotheek, met hun versies | 730 dagen | `GOVCHAT_PROMPT_RETENTION_DAYS` | Een voorzichtige schatting op basis van de laatste wijziging van de promptgroep (`updatedAt`), of het aanmaken als er geen wijziging is. Dit is **niet het moment van laatste gebruik**. Promptgroepen die door Langfuse worden beheerd, blijven staan omdat hun bron extern is. Met een groep verdwijnen ook de versies en de rechten in LibreChat. |
| Afbeeldingen die GovChat heeft gemaakt | 30 dagen | `GOVCHAT_GENERATED_IMAGE_RETENTION_DAYS` | De wijzigingstijd van het bestand. Alleen bestanden met een naam uit de afbeeldingsfunctie van GovChat worden uit de gedeelde afbeeldingenmap verwijderd. |
| Status van afbeeldingstaken | 24 uur | `IMAGE_JOBS_TTL_HOURS` | Het beheerpaneel verwijdert afgeronde taken na deze termijn. Dit staat los van de bewaartermijn van de afbeeldingen zelf. |
| Uitvoeringen in n8n | 718 uur (29 dagen en 22 uur), plus de opruimrondes van n8n | `N8N_EXECUTION_RETENTION_HOURS`, `N8N_EXECUTION_HARD_DELETE_BUFFER_HOURS`, `N8N_EXECUTION_HARD_DELETE_INTERVAL_MINUTES`, `N8N_EXECUTION_SOFT_DELETE_INTERVAL_MINUTES` | Uitvoeringen in PostgreSQL: alleen mislukte uitvoeringen worden bewaard, geslaagde en handmatige niet. n8n markeert ze eerst als verwijderd en wist ze daarna definitief. De marge van twee uur dekt de standaardrondes van 60 minuten (markeren) en 15 minuten (definitief wissen). |
| Logbestanden van n8n | 30 dagen | `N8N_LOG_RETENTION_DAYS` | n8n schrijft alleen foutmeldingen naar het gedeelde logvolume. De aparte container `n8n-log-pruner` roteert elk uur en verwijdert geroteerde logbestanden die ouder zijn dan deze instelling. |

De vier termijnen van de opruimtaak (gesprekken, uploads, prompts en gemaakte afbeeldingen) kun je ook instellen in GovChat Admin, onder **Archief en bewaartermijnen**. Wat je daar opslaat, gaat voor `.env` en geldt vanaf de volgende opruimronde. Op die pagina staat ook de verantwoording van elke opruimronde: wat er is vernietigd, in aantallen en zonder inhoud. Zie [Archief en bewaartermijnen](archief.md).

Hoe vaak de opruimtaak draait, stel je in met `GOVCHAT_RETENTION_SWEEP_INTERVAL_MINUTES`. De waarde is nooit groter dan de helft van de kortste bewaartermijn; maak je in het beheerpaneel een termijn korter, dan past de opruimtaak dat bij de volgende ronde aan. De grenzen liggen één opruimronde eerder, zodat een gezonde, draaiende installatie gegevens verwijdert vóór ze de maximale leeftijd bereiken.

Valt de opruimtaak uit, dan start hij los van de webomgeving opnieuw en gaat het opruimen verder zodra hij weer verbinding heeft. Tijdens een storing, bij onbereikbare opslag, bij een mislukte start of bij herhaalde verwijderfouten kan de termijn dus worden overschreden; zulke fouten staan in het logboek en worden opnieuw geprobeerd. Beschouw het beleid daarom pas als een harde verwijdergarantie nadat je het op de eigen installatie hebt bewaakt, inclusief de opslag en de back-ups.

## Instellingen van n8n

De Compose-service zet:

- `EXECUTIONS_DATA_SAVE_ON_ERROR=all`
- `EXECUTIONS_DATA_SAVE_ON_SUCCESS=none`
- `EXECUTIONS_DATA_SAVE_MANUAL_EXECUTIONS=false`
- `EXECUTIONS_DATA_PRUNE=true`
- `EXECUTIONS_DATA_MAX_AGE` op de waarde van `N8N_EXECUTION_RETENTION_HOURS` (standaard 718 uur)
- `EXECUTIONS_DATA_HARD_DELETE_BUFFER=0`, zodat er na de bewaartermijn geen extra wachttijd bijkomt
- definitief wissen elke 15 minuten en markeren elke 60 minuten (standaard)
- `N8N_LOG_LEVEL=error`

De inhoud van geslaagde workflows wordt dus niet als uitvoering bewaard. Mislukte uitvoeringen worden na 718 uur gemarkeerd en daarna door n8n definitief gewist. Met de buffer van 0 uur en de standaardrondes is dat naar verwachting binnen 30 dagen afgerond. Het eigen logbestand van n8n bevat alleen fouten en wordt na de ingestelde termijn geroteerd en opgeruimd. De uitvoer van de container zelf (stdout en stderr) kan nog korte meldingen over starten en stoppen bevatten; Docker begrenst die apart op grootte en aantal bestanden.

## Wat dit beleid niet dekt

- Vanaf LibreChat 0.9.0 gaat een bestand dat een gebruiker zelf verwijdert eerst naar een prullenbak. LibreChat ruimt die na `fileTrashRetentionDays` dagen op (standaard 30, in te stellen in `librechat.yaml`). Het bewaarbeleid en een AVG-verzoek wachten daar niet op: hoort een bestand bij een gesprek of gebruiker die wordt verwijderd, dan verdwijnt het ook uit de prullenbak. Wil je dat een los verwijderd bestand sneller weg is, verlaag dan die instelling.
- Geüploade bestanden worden via de bestandsdienst van LibreChat verwijderd, niet alleen uit MongoDB. Lukt het verwijderen uit de opslag niet, dan blijft het bestand in de wachtrij voor een nieuwe poging. Bewaak daarom de meldingen met `[govchat-retention]` en de fouten van de bestandsopruiming van LibreChat.
- De termijn voor prompts is bewust een schatting op leeftijd, geen termijn vanaf het laatste gebruik. Heeft je organisatie een exacte termijn vanaf laatste gebruik nodig, dan vraagt dat een eigen tijdstempel in een overlay op een vastgezette versie, en een voorzichtige overgang voor bestaande promptgroepen.
- Referentiedocumenten in het beheer van het Beleidskompas zijn gedeeld, samengesteld bronmateriaal en geen uploads van gebruikers. Gegenereerde workflows kunnen kopieën van dat materiaal bevatten, en het beheerpaneel verwijdert die niet uit de in n8n opgeslagen workflows. Zet daarom geen persoonsgegevens of andere gereguleerde gegevens in die bibliotheek, tenzij de eigenaar eerst een bewaartermijn voor de bron en de kopieën heeft vastgesteld. De geschiedenis van de crawler valt buiten dit beleid en is alleen begrensd op een aantal items; dat onderdeel wordt uitgefaseerd.
- De eerste keer dat `n8n-log-pruner` draait, geldt als startpunt. Is er dan een actief logbestand zonder eerdere rotatie, dan wordt dat bestand leeggemaakt, omdat de leeftijd van de inhoud onbekend is.
- Docker-volumes, momentopnamen en back-ups van databases, momentopnamen van het bestandssysteem en wat een leverancier van zijn kant bewaart, vallen buiten deze opruimtaak. Stel daarvoor apart een bewaartermijn in. Iets dat uit de draaiende toepassing is verwijderd, staat nog in een eerder gemaakte back-up.
- Prompts die extern in Langfuse staan, worden niet door GovChat verwijderd. De eigenaar past daar een eigen bewaartermijn toe.
- De installatie heeft meer opslag: een eigen PostgreSQL-database van LiteLLM (`DATABASE_URL` is ingesteld), PostgreSQL van n8n, Redis, Meilisearch, Qdrant en pgvector. Dit beleid schakelt de registratie van verzoeken en verbruik in LiteLLM **niet** uit en ruimt die niet op. Zolang niet is nagegaan of die database inhoud van vragen en antwoorden bevat en er geen beleid op is toegepast, kun je niet stellen dat na 30 dagen alle kopieën van een gesprek weg zijn. Ook sessies en cache in Redis, zoek- en vectorindexen, logboeken bij leveranciers en back-ups vragen een eigen controle en bewaartermijn.

## Bewaren wat moet blijven

GovChat-NL is geen archief. Wat bewaard moet blijven, legt de medewerker vast in het DMS met **Bewaren voor het archief** boven een gesprek of de export **Voor het archief** in Transcriptie. Zie [Archief en bewaartermijnen](archief.md) en, voor de archivaris, [GovChat-NL en de Archiefwet](compliance/archiefwet.md).

## Verzoeken van één medewerker

Wil een medewerker de eigen gegevens inzien of laten verwijderen vóór de bewaartermijn verloopt, gebruik dan de pagina **AVG-verzoeken** in GovChat Admin. Zie [AVG-verzoeken](avg-verzoeken.md).

## Beheer

Vergelijk de waarden in je eigen `.env` met [`.env.example`](../.env.example) en maak daarna `govchat-retention` opnieuw aan om een gewijzigde bewaartermijn toe te passen. Maak `librechat` alleen opnieuw aan als je het gedrag van tijdelijke gesprekken of een andere instelling van de toepassing wijzigt. De Compose-configuratie controleer je zo:

```sh
docker compose --env-file .env.example config --quiet
```

Controleer na de uitrol of `govchat-retention` de ingestelde termijnen in het logboek meldt, en bekijk regelmatig het logboek en de status van de container op fouten bij het starten of opruimen. Mislukt de start, dan stopt de taak met een foutcode zodat Compose hem opnieuw start.
