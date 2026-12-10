# Beveiligde nightly-ingesthistorie (gebruikersdeel c)

Dit is de productiebron van de bestaande n8n-dispatcher, niet een tweede scheduler.
De bestaande 02:00 Europe/Amsterdam-regel, spring-forward fallback, dagelijkse
uniciteit, ownership, kernel-lock en restart-recovery zijn behouden. De controller
blijft gepind op de bestaande Limburg-run/collectie/modelidentiteit. Er worden
geen nieuwe collecties, aliaswissels of autonome retries toegevoegd.

## Gebruikerstoegang

Na de beheerder-deployment: open de **bestaande GovChat Overlay Admin**, log in
met de bestaande beheerlogin en kies **Dashboard → Ingesthistorie**. Dit is niet
het aparte LibreChat root-admin-panel. De native routes zijn `/ingest-history`
en `/api/ingest-history`; beide gebruiken de bestaande `requireAuth`-sessie en
TTL. Gebruik de bestaande afgeschermde management-host zonder padrewrites.

Als er geen geschikte management-host beschikbaar is, is er een direct bruikbare
route zonder nieuwe publieke nginx-configuratie:

```sh
# Op de computer van de bevoegde beheerder; vervang alleen SSH_USER@HOST.
ssh -N -L 13002:127.0.0.1:3002 SSH_USER@HOST
```

Open vervolgens **http://127.0.0.1:13002/login**, log in en ga via het menu naar
**http://127.0.0.1:13002/ingest-history**. Gebruik het bestaande loopbackpoortnummer
als `GOVCHAT_OVERLAY_ADMIN_PORT` afwijkt van 3002. Geen toegang via de publieke
chat-API, geen Docker-socket, shell/log-API of openbare tokenroute nodig. Een
302 naar login zonder geldige sessie is het bestaande authcontract. Een 503 in
de viewer betekent ontbrekende configuratie of een onbereikbare controller,
niet een lege succesvolle ingest. Vernieuwen is handmatig; maximaal 20 rijen
standaard, 30 per API-pagina, offset maximaal 10000.

## Betekenis en bewijsgrenzen

* `claimed_at` is de n8n-claim. `started_at` is de vastgelegde daadwerkelijke
  workerstart onder de lock, vóór refresh/execute. `ended_at` is het einde van
  deze wrapper inclusief afronding/publicatie. De duur gebruikt deze twee
  werkelijke tijden; nooit de claim als vervangende workerstart.
* Oude jobs hebben geen nieuwe statistieken. Hun sessietellers, workerstart en
  duur blijven **null/onbekend**. Bestaande eindtijden/checkpointcounts blijven
  beschikbaar onder hun eigen labels, zonder reconstructie van dagtellers.
* Bij crash/recovery is het precieze einde niet bewezen: `ended_at` en duur zijn
  null; `recovered_at` is alleen het moment waarop onderbreking is vastgesteld.
  De reeds gecommitte sessie-uitkomsten blijven leesbaar. Inflight externe
  acknowledgements zonder checkpointcommit worden niet als succes geteld.
* Nieuw/aangepast zijn **unieke succesvol geïndexeerde documenten per sessie**,
  geclassificeerd met de task-waarde `has_vector` vóór verwerking. De eerste
  succesvolle indexering van een document in die sessie bepaalt de classificatie;
  herhaalde successen tellen niet dubbel. Dit is lokaal checkpointbewijs, geen
  onafhankelijke historische vergelijking met Qdrant. Verwijderd is een uniek
  document met bevestigde delete én persisted outcome, niet snapshot-afwezigheid.
* Processed is het aantal gecommitte taakuitkomsten (inclusief fouten/deletes).
  Failures zijn mislukte taakpogingen. Retries zijn pogingen met voorafgaande
  `attempts > 0` of retry-status. Een ongewijzigd snapshotrecord is geen
  processed document. Nieuwe TOPdesk-sessies hebben geen workerinstrumentatie en
  blijven hiervoor onbekend; de viewer toont hun bestaande ledgerstatus.
* Snapshotdelta is het verschil tussen de audit vóór en na deze sessie, binnen
  dezelfde generatie, of de audit van een tijdens deze sessie gestarte generatie.
  Het bevat echte audittoevoegingen/-overgangen (ook negatieve overgangen), geen
  cumulatieve "nieuw vandaag"-labels. Document-, Meeting- en Motion-audit staan
  apart. **Generatie-audit** en **checkpointcounts** blijven expliciet cumulatief.
  Bij onderbreking vóór auditfinalisatie blijft de snapshotdelta onbekend.
* Workerperformance bewaart concurrency/peak, elapsed, throughput en stage
  calls/seconds. Bij uitvoering die vroeg stopt worden beschikbare metingen
  bewaard; niet beschikbare waarden blijven null. Stage- en task-seconden zijn
  gesommeerde arbeid en kunnen door concurrency groter zijn dan wall-clockduur.
* `success` betekent **sessie afgerond**, niet volledig corpus. Retry/pending/
  processing of niet afgeronde inventory geeft `incomplete`. Dead letters of
  behouden ontbrekende Document-records maken corpus compleet **false**, ook als
  de sessie afgerond is. De bekende dead_letter=203/retry=2 bewijzen dus geen
  corpusvolledigheid. Indexed=56649 is geen nieuwe dagteller en geen onafhankelijke
  actuele source count. Complete=true betekent slechts het bestaande checkpoint-
  criterium; een onafhankelijke volledige actuele bronverificatie ontbreekt.

## Beveiliging en opslag

De bestaande starttokenfile blijft alleen in n8n/controller. De nieuwe, **andere**
historytokenfile wordt readonly in controller en admin gemount. De historytoken
werkt uitsluitend op GET `/history`; hij werkt niet op `/status`, `/preview`,
claim/start/finish. Zonder historytoken is history fail-closed. De admin leest de
tokenfile alleen server-side en vraagt een vast controllerdoel met vaste GET-route
op. Redirects worden niet gevolgd; response maximaal 256 KiB, absolute deadline
5 seconden, één upstreamrequest tegelijk, 30 geauthenticeerde API-verzoeken/minuut
globaal. Controller begrenst history tot 60 verzoeken/minuut en SQL leest readonly.
Sessiejournalqueries hebben een extra querydeadline. Fouten worden generiek
weergegeven, nooit een exceptionbody/URL/token.

Beide lagen hanteren onafhankelijke allowlists. De viewer ontvangt geen owner,
execution-ID, entity-ID, raw source records, documenten, cursors, evidence/errors,
URL's of secrets. UI gebruikt tekstnodes, geen upstream HTML. De lokale
`ingest_outcomes`-journal bevat alleen interne entity-ID, resultaatcategorie,
retryflag en verstreken taakduur; hij is uitsluitend in het bestaande ingestvolume
opgeslagen en wordt niet direct door admin gemount. De ledger voegt alleen een
nullable observation-ID toe; oude rows worden niet herschreven. Outcomes en
checkpointwijzigingen worden in dezelfde ingest-SQLite-transactie vastgelegd.
Afgeronde sessies hebben ook een veilige samenvatting in de duurzame jobsledger.
Er is geen automatische pruning; beheer monitort volumegebruik en bewaart beide
SQLite-volumes inclusief WAL. Oudere controller/worker versies negeren de extra
kolom/tabellen. Bij rollback niet verwijderen of reconstrueren.

## Veilige deployment — alleen door parent/beheerder, niet door deze PR-taak

1. Wacht op groene secretvrije CI. Verifieer dat **geen ingest actief** is. Bewaar
   de bestaande controllerprojectnaam/composeconfig, image-ID's, envfile,
   tokenfile en volume-identiteiten. Maak consistente SQLite-backups via SQLite
   backup-API/snapshot terwijl idle; kopieer geen losse SQLite-file zonder WAL.
   Geen ingest/retry/fresh/refresh/verify-CLI uitvoeren voor deze deployment.
2. Bouw vanuit een broncheckout van deze commit, niet vanuit ignored runtimecode:

   ```sh
   REV=$(git rev-parse --short=12 HEAD)
   docker build -f services/openbesluitvorming-ingest/Dockerfile \
     -t "govchat-openbesluitvorming-ingest:history-$REV" services
   docker build -f services/openbesluitvorming-nightly/Dockerfile \
     --build-arg "INGEST_IMAGE=govchat-openbesluitvorming-ingest:history-$REV" \
     -t "govchat-nightly-sync:history-$REV" services
   docker build -t "govchat-overlay-admin:history-$REV" services/admin-overlay/admin
   ```

   Geen registrycredentials/secrets in buildargs. De controllerimage bevat de
   nieuwe worker én metadata/statsbron van dezelfde commit; geen oude live-base
   hergebruiken. Dit bouwt images maar start geen services. De afzonderlijke
   handmatige ingestservice hoeft hiervoor niet gestart of gerecreëerd te worden.
3. Maak op een **beschermde hostlocatie buiten de repository** een afzonderlijke
   historytoken van ten minste 32 tekens (bijvoorbeeld 48 random bytes als hex).
   Gebruik umask 077; schrijf rechtstreeks naar het bestand, print hem niet.
   Laat UID 10001 hem kunnen lezen (0400, owner 10001; adminimage draait standaard
   als root). Bij een geharde niet-root admin: gebruik een gecontroleerde gedeelde
   groep en 0440. Parentdirectory blijft beschermd. Nooit in `.env`, Git, frontend,
   `/publish`, PR-body of logs publiceren. Maak de bestaande starttoken niet
   beschikbaar aan admin. Rotatie vervangt beide readonly mounts en recreëert
   alleen de twee services terwijl idle.
4. Geef de standalone controller-template expliciet deze operatorvariabelen:

   | Variabele | Waarde/voorwaarde |
   |---|---|
   | NIGHTLY_CONTROLLER_IMAGE | govchat-nightly-sync:history-$REV |
   | NIGHTLY_CONTROLLER_ENV_FILE | absolute bestaande beschermde controller.env |
   | NIGHTLY_START_TOKEN_FILE | absolute bestaande starttokenfile |
   | NIGHTLY_HISTORY_TOKEN_HOST_FILE | absolute nieuwe beschermde historytokenfile |
   | NIGHTLY_INGEST_VOLUME | bestaande govchat-nl_openbesluitvorming-ingest-state |
   | NIGHTLY_JOBS_VOLUME | bestaande govchat-nightly-sync-jobs |
   | NIGHTLY_NETWORK_NAME | bestaande librechat-net |
   | INGEST_HISTORY_ADMIN_IMAGE | govchat-overlay-admin:history-$REV |

   De controller behoudt zijn bestaande integratie-envfile (Qdrant/LiteLLM/Tika,
   credentials en workerlimieten), niet de admin. Mounts blijven `/state`, `/jobs`
   en `/run/secrets/nightly-token`; alleen
   `/run/secrets/nightly-history-token` wordt toegevoegd. Intern netwerkalias
   blijft `nightly-sync`, interne poort 8091, **geen hostpoort**.
5. Vervang de **bestaande** controller, niet een extra parallel project. Gebruik
   dezelfde bestaande composeprojectnaam (parent controleert de oorspronkelijke
   composeprojectlabels) en de template. Bekijk configuratie alleen met `config
   --quiet`, niet een env-/secretdump:

   ```sh
   docker compose -p "$EXISTING_NIGHTLY_PROJECT" \
     -f services/openbesluitvorming-nightly/compose.example.yml config --quiet
   docker compose -p "$EXISTING_NIGHTLY_PROJECT" \
     -f services/openbesluitvorming-nightly/compose.example.yml \
     up -d --no-deps --no-build --force-recreate nightly-sync
   ```

   Dit is alleen toegestaan terwijl idle en buiten de dispatch-window. Als de
   bestaande projectidentiteit niet zeker is, eerst de template in diens
   bestaande deploymentconfig opnemen; geen tweede container/alias starten.
   N8n-workflows/credentials/schedules **niet** importeren, activeren of wijzigen.
   De workflowbuilder is slechts een inactieve secretvrije regressie-template.
6. Voeg `docker-compose.ingest-history.yml` als laatste override toe aan de
   **bestaande volledige** admin-composeconfig (inclusief private overrides),
   met diens bestaande projectnaam. De admin behoudt auth/config/data/publish en
   loopbackpoort; krijgt uitsluitend de nieuwe historytokenmount en deze env:
   `INGEST_HISTORY_CONTROLLER_URL=http://nightly-sync:8091` en
   `INGEST_HISTORY_TOKEN_FILE=/run/secrets/nightly-history-token`.
   Recreate alleen `govchat-overlay-admin`, met `up -d --no-deps --no-build
   --force-recreate govchat-overlay-admin`. Geen algemene Compose-up/down,
   geen nieuwe root-admin-image, geen wijzigingen aan chat/n8n/reverse proxy.

## Readonly deploycheckplan en rollback

* Controller health healthy, één controller/alias, bestaande volumes en
  timezone/concurrency/env bewaard. Starttokenmount blijft alleen controller.
  Geen Docker-socket, ingestvolume/jobsvolume of integratie-env in admin.
* Operator controleert GET `/history` intern: zonder token 401; met historytoken
  200; met starttoken 401. Lees token uitsluitend in het containerproces uit
  de gemounte file, niet als CLI-argument/env/stdout. GET `/status` met historytoken
  geeft 401. **Geen POST/start/claim/refresh/retry/deletes testen op live**.
* Zonder adminsessie geven beide native routes loginredirect; verlopen sessie
  werkt niet. Na login werkt menu/URL, 20 rijen en volgende/vorige pagina.
  Body bevat uitsluitend het beschreven schema. Oude sessies tonen onbekende
  nieuwe tellers/duur; geen secrets/owners/documenten/foutdetails. Historische
  checkpointdeadletters/retries leveren geen compleet=true op.
* Leg de bestaande bekende checkpointtelling (56649, dead 203, retry 2,
  generation 2/apply) alleen als **parent aangeleverde uitgangscontext** vast,
  niet als door deze taak opnieuw geverifieerd. Vergelijk readonly status vóór/
  na deployment: geen dataset-, retry-, generation- of schedulemutaties.
* Toekomstige sessiemetingen worden pas bewezen bij de eerstvolgende **reeds
  geplande** nightly-run; niet via een handmatige proefingest. Gebruik daarna
  de viewer om sessieafronding, mutaties, performance en corpusflag te controleren.
* Rollback terwijl idle: recreate alleen controller en admin met vorige image/
  config. Laat beide volumes en alle extra historische rijen/tabellen intact.
  Geen `down -v`, schema cleanup, cursorwijzigingen of re-ingest. Zo blijft de
  startownership/schedulebeveiliging behouden, ook bij mislukte viewerconfiguratie.

## Tests (geen secrets of echte integraties)

`python3 scripts/run_regressions.py` bouwt een publieke bron-snapshot en voert de
bestaande netwerkloze suites uit; deze history-tests zijn automatisch opgenomen.
Gericht: Python discovery onder `tests/agents` voor
`test_openbesluitvorming*.py`; adminimage `node --test
tests/manual/ingest-history.test.js`. Fixtures bewijzen migratie, DST/ownership/
recovery, unieke sessiesuccessen, retry/failure-semantiek, atomaire journaling,
snapshotdelta, auth/readtoken-isolatie, redactie, grenzen, timeouts en menu/wiring.

## Host-runtime admission

See [host admission and dispatch failure accounting](HOST-RUNTIME.md).
This optional adapter is no-authorization hardening, not broker restart recovery.
Installation rejects the current protected worker interface before wrapper or
claim mutation. Replacing that controller with the source controller is not an
integration path. A separate source dispatch fix records only proven non-start
of a newly owned claim; it does not explain the missed production nights.
Production integration and recovery remain blocked; no production deployment,
activation, scoped grant, reset or replay is included.
