# Back-up en herstel

Een back-up is pas iets waard als je hem kunt terugzetten. GovChat-NL bewaart gegevens op veel plekken. Met `make backup` stel je ze allemaal in één keer veilig, met `make restore` zet je een complete installatie terug. Een test in CI bewijst bij elke wijziging dat dat werkt.

Deze handleiding is voor de beheerder van een server.

## Een back-up maken

```sh
make backup
```

De stack moet draaien. Het commando gebruikt dezelfde Compose-bestanden en profielen als de stack zelf (`COMPOSE_FILE` en `COMPOSE_PROFILES` in `.env`, zie [serverspecifieke instellingen](serverspecifieke-instellingen.md)). Het resultaat is één bestand, bijvoorbeeld `govchat-backup-20270110-020000.tar`, in de map uit `GOVCHAT_BACKUP_DIR`. Alleen de eigenaar kan het lezen.

Wat erin zit:

| Onderdeel | Wat | Hoe |
| --- | --- | --- |
| MongoDB | Gesprekken, gebruikers en instellingen van LibreChat | Dump terwijl de stack draait |
| n8n-database | Workflows en uitvoeringen | Dump terwijl de stack draait |
| LiteLLM-database | Sleutels, budgetten en modellen | Dump terwijl de stack draait |
| pgvector | Vectoren van bijlagen in de chat (alleen met profiel `rag` of `admin`) | Dump terwijl de stack draait |
| Uploads en afbeeldingen | Bestanden van gebruikers | Map ingepakt |
| Beheerpaneel | Instellingen en gegevens van GovChat Admin en de apps | Map ingepakt |
| Archief | Bewaartermijnen uit het beheerpaneel en de verantwoording van vernietiging ([archief](archief.md)) | Map ingepakt |
| n8n-bestanden | De map van n8n | Map ingepakt |
| Qdrant | Kennisbank en raadsinformatie | Map ingepakt; Qdrant ligt daarvoor enkele seconden stil |
| OpenBesluitvorming en documentbibliotheek | Voortgang van de import en de bibliotheek, als die aan staan | Map ingepakt |
| Serverinstellingen | `.env` en `docker-compose.local.yml` | Bestand gekopieerd |

Wat er niet in zit: de zoekindex van Meilisearch en de cache van Redis. Die zijn afgeleid. Bij herstel worden ze leeggemaakt, waarna LibreChat de zoekindex zelf opnieuw opbouwt. Gebruikers moeten na een herstel opnieuw inloggen. Logboeken gaan ook niet mee.

In de back-up staat een `manifest.json` met de versie van GovChat-NL, het tijdstip en van elk onderdeel een controlesom. Een onderdeel dat onderweg beschadigd raakt, wordt bij het terugzetten geweigerd. Een back-up controleren zonder iets te wijzigen kan altijd:

```sh
make backup-controleren BACKUP=/pad/naar/govchat-backup-20270110-020000.tar
```

Elke database is op zichzelf consistent. De databases worden kort na elkaar gemaakt, niet op precies hetzelfde moment. Wil je een back-up zonder enige activiteit ertussen, plan hem dan 's nachts.

## Terugzetten

```sh
make restore BACKUP=/pad/naar/govchat-backup-20270110-020000.tar
```

Op een nieuwe server: zet eerst de repository neer met dezelfde versie als in de back-up (`git checkout v26.12.0`) en zet de back-up op de server. Een `.env` is niet nodig: het commando zet die uit de back-up neer. Daarna doet `make restore` alles:

1. het pakt de back-up uit en controleert elke controlesom;
2. het weigert een back-up van een andere versie dan de checkout (zie hieronder);
3. het vraagt om bevestiging (`HERSTEL` typen; `JA=1` slaat dat over);
4. het stopt de stack, zet elke map terug met dezelfde eigenaar en rechten, en maakt de zoekindex en de cache leeg;
5. het start de databases, gooit hun inhoud weg en zet de dump terug;
6. het start de stack.

Bestaat `.env` al en wijkt die af van de back-up, dan blijft jouw `.env` staan en komt de versie uit de back-up ernaast als `.env.uit-backup`. Vergelijk ze. `N8N_ENCRYPTION_KEY`, `CREDS_KEY` en `CREDS_IV` moeten gelijk zijn aan die van de oude server, anders zijn opgeslagen inloggegevens niet meer te lezen.

Een back-up van een andere versie zet je terug op die versie, en daarna werk je bij volgens [bijwerken](bijwerken.md). Zo draaien de [migraties](migraties.md) gewoon mee. Weet je zeker dat het kan, dan slaat `python3 scripts/backup.py terugzetten <bestand> --andere-versie` die controle over.

Na het terugzetten: laad de workflows opnieuw als dat bij je versie hoort (`make reload-workflows`), kijk op de [statuspagina](statuspagina.md) en open een oud gesprek.

## Inplannen

Maak elke nacht een back-up, bijvoorbeeld met cron van de gebruiker die de stack beheert:

```cron
15 2 * * * cd /srv/govchat-nl && make backup >> /var/log/govchat-backup.log 2>&1
```

Het commando ruimt zelf oude back-ups op en houdt er `GOVCHAT_BACKUP_KEEP` over. Twee back-ups tegelijk kan niet; de tweede stopt met een melding.

Na elke geslaagde back-up toont de [statuspagina](statuspagina.md) in GovChat Admin de regel **Back-up** met het tijdstip en of hij versleuteld is. Is de laatste back-up ouder dan twee dagen, dan staat die regel op **Storing**.

## Veilig bewaren

In een back-up staan gesprekken, documenten en alle geheimen uit `.env`. Behandel hem als het meest vertrouwelijke bestand van de server.

- **Versleutel.** Zet `GOVCHAT_BACKUP_GPG_RECIPIENT` op de sleutel-ID of het e-mailadres van een openbare GPG-sleutel. Importeer alleen de openbare sleutel op de server (`gpg --import beheer-openbaar.asc`). De back-up heet dan `….tar.gpg`. Bewaar de geheime sleutel buiten de server, bijvoorbeeld in de kluis van je organisatie. Alleen waar die geheime sleutel staat, kun je terugzetten. Zonder deze instelling waarschuwt het commando dat de back-up niet versleuteld is.
- **Buiten de server.** Kopieer elke back-up naar een andere machine of opslag, bijvoorbeeld met de back-upvoorziening van je organisatie, `rsync` of `rclone`. Een back-up die alleen op de server staat, verdwijnt met de server.
- **Test het terugzetten.** Zet af en toe een back-up terug op een testserver. CI test het mechanisme; alleen jij kunt testen dat jouw back-up van jouw server compleet is.

## Instellingen

| Variabele | Standaard | Betekenis |
| --- | --- | --- |
| `GOVCHAT_BACKUP_DIR` | `$GOVCHAT_DATA_ROOT/backups` | Map waarin `make backup` de back-ups zet. Kies bij voorkeur een andere schijf of een gekoppelde netwerkmap. |
| `GOVCHAT_BACKUP_KEEP` | `7` | Hoeveel back-ups er in die map blijven staan. `0` ruimt nooit op. |
| `GOVCHAT_BACKUP_GPG_RECIPIENT` | leeg | Openbare GPG-sleutel waarmee de back-up wordt versleuteld. Leeg: niet versleuteld. |

Deze instellingen staan in `.env` of in de omgeving van het commando; de omgeving gaat voor. Ze staan niet in GovChat Admin. De back-up draait op de server zelf, buiten de containers, en het herstel moet ook werken als GovChat Admin er (nog) niet is. Zou GovChat Admin de doelmap of de sleutel kunnen wijzigen, dan kan wie het beheerpaneel overneemt de back-ups ergens anders heen sturen. GovChat Admin toont wel de uitkomst van de laatste back-up.

## Hoe het getest wordt

De workflow [Hersteltest](../.github/workflows/herstel.yml) draait op elke pull request en elke nacht. [`tests/herstel/hersteltest.py`](../tests/herstel/hersteltest.py) start een kleine installatie met de echte Compose-bestanden en verzonnen gegevens in MongoDB, de drie PostgreSQL-databases, Qdrant en elke bestandsmap, en:

1. maakt een back-up met `scripts/backup.py`;
2. controleert dat een beschadigde back-up wordt geweigerd;
3. gooit alle containers, volumes en mappen weg;
4. zet de back-up terug en controleert dat elke waarde terug is, met dezelfde eigenaar en rechten, en dat zoekindex en cache leeg zijn;
5. voegt gegevens toe en zet dezelfde back-up nog eens terug: wat er na de back-up bij kwam, moet weg zijn.

Lokaal draai je hetzelfde met `make hersteltest` (Docker nodig). De onderdelen zonder Docker staan in `tests/test_backup.py`.
