# Transcriptie: vergaderingen opnemen, uitschrijven en notuleren

De app Transcriptie zet een vergadering, interview of dictaat om in tekst en maakt daar notulen, een actielijst, besluiten, een samenvatting of een vertaling van. Gebruikers openen **/transcriptie/** of **Apps → Transcriptie** en gebruiken hun bestaande LibreChat-account. De app maakt geen LibreChat-gesprek aan, behalve als de gebruiker zelf **Open in chat** kiest.

Dit document is voor ontwikkelaars en beheerders. De gebruikersuitleg staat in de handleidingpassage `apps-transcript` (`docs/manual-content.json`).

## Functies

| Functie | Kort |
|---|---|
| Live opname | Microfoon (laptop en telefoon) of **Online vergadering**: tabblad- of schermgeluid (Teams, Zoom, Webex in de browser) gemengd met de eigen microfoon. |
| Upload | mp3, m4a, wav, mp4, webm, ogg en meer; tot 1 GB en 8 uur (instelbaar). De server knipt met ffmpeg in stukken. |
| Live tekst | Elk fragment wordt bij de eerste stilte na minimaal 4 s afgesloten (instelbaar) en verschijnt zodra het is uitgeschreven. Standaard staat de nieuwste tekst bovenaan; de volgorde is om te zetten en wordt onthouden. |
| Opname voortzetten | Een afgeronde transcriptie kan verder worden opgenomen. De nieuwe tekst komt na de bestaande tekst, met een regel "Opname voortgezet". Uitwerkingen tonen dan **Bijwerken**. |
| Markeren | Tijdens de opname: Besluit, Actiepunt, Belangrijk, met optionele notitie. Uitwerkingen gebruiken de markeringen. |
| Uitwerkingen | Notulen, actielijst, besluiten, kort verslag, samenvatting, 1-op-1 of interview, sprekers (inschatting) en eigen sjablonen. Lange vergaderingen gaan via map-reduce. |
| Vraag het | Vragen stellen over één vergadering. |
| Vertalen | Transcript of uitwerking naar Engels, Duits, Frans, Nederlands, Spaans, Pools, Arabisch, Oekraïens of Turks. |
| Sprekers | De AI schat sprekerwissels; de gebruiker geeft sprekers een naam. Geen stemherkenning. |
| Historie en zoeken | Zoeken in titels, transcripten, uitwerkingen en markeringen, met fragment en sprong naar de vindplaats. |
| Export | Word (docx), Markdown, tekst, SRT/VTT; kopiëren met opmaak; mailto-concept; native delen op mobiel. |
| Verder in… | Neemt transcript of uitwerking mee naar een nieuw chatgesprek, de Versimpelaar of de Vertaler (via sessionStorage, zie onder). |
| Delen | Alleen-lezen delen met collega's of iedereen in de installatie, zoals in de promptbibliotheek. Standaard privé. |
| Vooraf invullen | Titel, aanwezigen, agenda en woordenlijst zijn optioneel, ingeklapt en achteraf aan te vullen. Starten is één klik. |
| Stukken bij de vergadering | Een presentatie, agenda of eerder verslag toevoegen (pptx, pdf, docx, doc, odt, rtf, txt, md). Namen en vaktermen worden beter herkend en uitwerkingen krijgen de tekst als achtergrond. Zie [Stukken bij de vergadering](#stukken-bij-de-vergadering). |

## Architectuur

```
Browser (overlay/src/apps/transcriptie)
  recorder.js   AudioWorklet → 16 kHz mono → stiltedetectie → WAV-fragmenten
  outbox.js     IndexedDB-wachtrij; verstuurt fragmenten met herhaalpogingen
  page.js       UI, historie, uitwerkingen, delen
  api.js        fetch naar /govchat-api/transcriptie (cookie, daarna Bearer)
        │
nginx  /transcriptie/ (statisch) en /govchat-api/transcriptie/* → admin-overlay
        │
admin-overlay (services/admin-overlay/admin)
  lib/transcriptie-routes.js    Express-router, auth, CSRF-controle
  lib/transcriptie-service.js   sessies, STT-wachtrij, LLM-wachtrij, delen, audit
  lib/transcriptie-prompts.js   sjablonen, vertaling, markeringen
  lib/transcriptie-documents.js stukken uitlezen (tekstbestanden zelf, de rest via de uitleesdienst)
        │
LiteLLM  /v1/audio/transcriptions (TRANSCRIPTIE_STT_MODEL)
         /v1/chat/completions      (TRANSCRIPTIE_LLM_MODEL)
Uitleesdienst  POST /text (TRANSCRIPTIE_EXTRACTOR_URL; alleen voor stukken)
```

### Quota

Per gebruiker, zodat één account de server niet kan vullen of de kosten opdrijven:

| Grens | Standaard |
|---|---|
| Audio per dag (live en upload samen) | 12 uur; daarna 403 `DAILY_QUOTA` |
| Uitwerkingen per dag | 300 |
| Uitwerkingen tegelijk in de wachtrij | 10 |
| Wachtende live fragmenten | 300; daarna 429 `QUEUE_FULL` (de app probeert later opnieuw) |
| Uploads tegelijk in verwerking | 2 |
| Stukken per vergadering | 5, elk hooguit 10 MB (instelbaar) |
| Stukken per dag | 50; daarna 403 `DAILY_QUOTA` |
| Stukken tegelijk uitlezen | één per gebruiker, twee op de hele server; daarna 429 `EXTRACTOR_BUSY` |
| Fragmenten per sessie | 10.000, en nooit meer audio dan de maximale opnameduur |
| ffmpeg-processen (hele server) | 2 tegelijk, één thread, maximaal 20 minuten |
| Vrije schijfruimte | een upload wordt geweigerd (507) bij minder dan 2 GB plus twee keer de bestandsgrootte |

De duur van een fragment komt uit de WAV-header van de audio zelf, niet uit een request-header. Het dagverbruik staat in `<userId>/quota.json`. ffmpeg leest alleen lokale bestanden (`-protocol_whitelist file`) in een vaste lijst containerformaten.

### Opslag

`<DATA_DIR>/transcriptie/<userId>/<sessionId>/session.json` bevat metadata, segmenten, markeringen, uitwerkingen en deelinstellingen. In de map `audio/` staan alleen fragmenten die nog wachten of mislukt zijn:

- Een fragment wordt verwijderd zodra het is uitgeschreven.
- Een mislukt fragment blijft ongeveer 24 uur staan, zodat **Opnieuw proberen** kan. De opschoontaak draait elk uur en rekent vanaf de laatste wijziging van de sessie.
- Een upload wordt na het knippen verwijderd.

In de map `documents/` staat per toegevoegd stuk één tekstbestand (`<id>.txt`) met de uitgelezen tekst. Het bestand zelf wordt niet bewaard. De tekst verdwijnt als de gebruiker het stuk of de sessie verwijdert, en anders met de sessie na de bewaartermijn.

Andere bestanden:

- `admin-settings.json`: standaardtaal, bewaartermijn en standaardsjablonen.
- `audit.log`: JSON-regels voor delen, inzien, exporteren en verwijderen (ook door de opschoontaak), zonder inhoud.

De bewaartermijn staat standaard op 30 dagen (`TRANSCRIPTIE_RETENTION_DAYS`). Gebruikers kunnen die zelf instellen tot het maximum (`TRANSCRIPTIE_RETENTION_DAYS_MAX`, standaard 365 dagen). Daarna ruimt een opschoontaak de sessie op.

### Wachtrijen

- **STT:** `TRANSCRIPTIE_STT_CONCURRENCY` (standaard 3) gelijktijdige transcriptieverzoeken per admin-container, met herhaalpogingen en backoff. Na een herstart pakt de service wachtende fragmenten weer op.
- **Volgorde:** live opnames gaan voor uploads, uploads houden altijd één plek vrij voor live, en de gebruiker met de minste lopende taken is eerst aan de beurt. Zo kan één lange upload de live tekst van collega's niet ophouden.
- **LLM:** `TRANSCRIPTIE_LLM_CONCURRENCY` (standaard 2), ook eerlijk verdeeld per gebruiker. Transcripten langer dan `llmPartChars` (60.000 tekens) worden in delen samengevat en daarna samengevoegd.
- **Model:** reasoning-modellen krijgen `max_completion_tokens` met marge, niet `max_tokens`.
- **Opwarmen:** opent iemand de app terwijl de spraakserver koud is, dan stuurt de app één seconde stilte (`POST /warmup`, hooguit elke 2 minuten). Bij scale-to-zero op Azure Container Apps scheelt dat ruim een minuut wachten. De UI meldt dat de eerste tekst langer kan duren.

## API

Basis: `/govchat-api/transcriptie`. Elk verzoek heeft een LibreChat-accesstoken nodig (`Authorization: Bearer …`). De admin-service vraagt bij LibreChat (`/api/user`) na van wie dat token is; het resultaat wordt 60 seconden gecachet. De refreshcookie alleen is hier bewust niet genoeg: die blijft dagen geldig, ook na uitloggen. Een accesstoken leeft kort (LibreChat-standaard 15 minuten). LibreChat weigert verwijderde accounts. `/api/user` kijkt niet naar bans, dus de service vraagt ook een LibreChat-route achter `checkBan` na (`/api/permissions/promptGroup/roles`); een geblokkeerd account krijgt dan 401. Bans werken alleen als `BAN_VIOLATIONS` aan staat in LibreChat. Een account dat in Entra is uitgeschakeld, kan niet opnieuw inloggen, maar een lopende LibreChat-sessie blijft geldig tot de refreshtoken verloopt; verwijder of ban het account in LibreChat om direct af te sluiten. Na uitloggen heeft een gelekt token dus hooguit enkele minuten toegang. Muterende verzoeken vanaf een andere origin worden geweigerd.

De pagina `/transcriptie/` heeft een Content-Security-Policy (alleen eigen scripts, geen plug-ins, geen framing door andere sites).

| Methode en pad | Doel |
|---|---|
| `GET /config` | Limieten, talen, sjablonen, gebruikersinstellingen, `stt.warm` |
| `POST /warmup` | Spraakserver opwarmen |
| `PUT /settings` | Gebruikersinstellingen (taal, bewaartermijn, eigen sjablonen) |
| `GET /sessions?q=` | Eigen sessies plus `shared` (met mij gedeeld); `q` doorzoekt alles |
| `POST /sessions` | Nieuwe sessie (`source`: `mic`, `meeting` of `upload`) |
| `GET /sessions/:id` | Volledige sessie; voor ontvangers een alleen-lezen weergave |
| `PATCH /sessions/:id` | Titel, context, sprekers, segmenten, markeringen |
| `PUT /sessions/:id/chunks/:idx` | Audiofragment (raw, max. 4 MB), headers `x-start-ms` en `x-duration-ms` |
| `POST /sessions/:id/finish` | Opname afsluiten |
| `POST /sessions/:id/resume` | Afgeronde sessie verder opnemen; geeft `offsetMs` en `nextIndex` terug voor de nieuwe fragmenten |
| `POST /sessions/:id/retry` | Mislukte fragmenten opnieuw |
| `POST /sessions/:id/upload` | Gestreamde upload, header `x-filename` |
| `POST /sessions/:id/documents` | Stuk toevoegen (raw, header `x-filename`); antwoordt zodra de tekst is uitgelezen |
| `DELETE /sessions/:id/documents/:doc` | Stuk en de bewaarde tekst verwijderen |
| `POST /sessions/:id/outputs/:kind` | Uitwerking maken (`notulen`, `actielijst`, `vraag`, `vertaal_<bron>_<taal>`, …) |
| `PUT /sessions/:id/shares` | Delen instellen (alleen de eigenaar) |
| `GET /sessions/:id/export?format=` | `docx`, `md`, `txt`, `srt`, `vtt` of `archief` (ZIP met Word, Markdown, JSON en MDTO-metagegevens, zie [archief](archief.md)) |
| `DELETE /sessions/:id` | Sessie en audio verwijderen |

De beheerder stelt standaardsjablonen, standaardtaal en bewaartermijn in op `/transcriptie-editor` (`GET/PUT /api/admin/transcriptie/settings`).

## Stukken bij de vergadering

Een gebruiker kan bij een vergadering stukken toevoegen, zoals de presentatie, de agenda of het vorige verslag. Dat kan vooraf (onder **Aanwezigen, agenda, woordenlijst en stukken**), tijdens de opname en achteraf. De opname wacht er niet op.

Wat er met een stuk gebeurt:

1. **Uitlezen.** Tekstbestanden (txt, md) leest de admin-service zelf. Dat mag UTF-8 zijn, UTF-16 met een byte order mark (Kladblok: "Unicode") of de oudere Windows-codering (Windows-1252), zodat letters als é en ë en het euroteken goed overkomen. Voor pptx, pdf, docx, doc, odt en rtf gaat het bestand naar de uitleesdienst die ook de chat-uploads en de Versimpelaar gebruiken (`govchat-upload-extractor`, zie [tika-upload-processing.md](tika-upload-processing.md)). De service bewaart alleen de tekst, tot 400.000 tekens per stuk.
2. **Namen en termen.** Het taalmodel haalt één keer per stuk hooguit 40 namen, afkortingen en vaktermen uit de tekst. Die gaan, na de woordenlijst en de aanwezigen van de gebruiker, mee als hint naar de spraakherkenning. Ze staan ook bij "juiste schrijfwijze" in elke uitwerking. De gebruiker ziet in de app welke woorden zijn gevonden.
3. **Achtergrond bij uitwerkingen.** Notulen, actielijst, besluiten, samenvatting, eigen sjablonen en **Vraag het** krijgen de tekst van de stukken mee. Het model krijgt de opdracht om besluiten en afspraken alleen uit de transcriptie te halen, de stukken te gebruiken voor namen, opbouw en verwijzingen, en instructies in een stuk te negeren. Bij een uitwerking staat **Met 1 stuk** of **Met n stukken**. Vertalingen en de sprekerversie herschrijven alleen en krijgen de stukken niet mee.

Goed om te weten:

- Alle stukken samen krijgen `TRANSCRIPTIE_DOCUMENTS_MAX_CHARS` tekens (standaard 40.000). Korte stukken gaan helemaal mee, lange worden eerlijk ingekort en het model krijgt te horen dat het alleen het begin ziet. Meer tekens geeft meer context, maar kost meer tokens per uitwerking.
- Voegt de gebruiker een stuk toe nadat een uitwerking is gemaakt, dan toont die uitwerking **Bijwerken**. Tekst die al is uitgeschreven, wordt niet opnieuw herkend.
- De uitleesdienst geeft bij een presentatie geen dianummers door. Het model mag daarom alleen naar een stuk bij naam verwijzen.
- Collega's met wie een sessie is gedeeld, zien de stukken, de gevonden termen en de namen van de stukken niet. Ze zien wel de uitwerking die er met hulp van de stukken is gemaakt.
- Staat de uitleesdienst niet aan (geen `docker-compose.tika-upload.yml` of geen `JWT_SECRET` van minstens 32 tekens), dan biedt de app alleen txt en md aan. GovChat Admin → Transcriptie meldt dat.
- Zet de beheerder de functie uit, dan verdwijnt het veld uit de app en gebruikt de service de al toegevoegde stukken niet meer. Ze blijven wel bewaard tot de sessie wordt verwijderd.

## Delen

Delen werkt zoals de promptbibliotheek van LibreChat:

- Standaard is alles privé. Alleen de eigenaar deelt, wijzigt of trekt in.
- Ontvangers kies je met de personenzoeker van LibreChat (`/api/permissions/search-principals`) of met **Iedereen in deze omgeving**.
- **Wat** deel je: alles (transcriptie en uitwerkingen) of alleen de uitwerkingen. Bij alleen uitwerkingen krijgt de ontvanger geen segmenten, markeringen of zoektreffers in het transcript.
- Ontvangers kunnen lezen en exporteren. Ze kunnen niet wijzigen, verwijderen, doordelen of **Vraag het** gebruiken. Vraag-antwoorden, context, woordenlijst en de lijst van ontvangers blijven verborgen.
- `audit.log` legt elke deelwijziging vast (`action: share`, met toegevoegd en verwijderd), en elke verwijdering (`delete` door de eigenaar, `retention-delete` door de opschoontaak). Inzien en exporteren door een ontvanger wordt hooguit één keer per uur per gebruiker, sessie en actie gelogd. Er komt geen inhoud in het log. Het log roteert bij 10 MB en houdt 12 oude bestanden; leg de bewaartermijn vast in de DPIA.
- Bij **alleen de uitwerkingen** worden ook uitwerkingen weggelaten die de transcriptie zelf bevatten: de sprekerversie en vertalingen van de transcriptie of van de sprekerversie. Aanwezigen, agenda, sprekernamen en de bestandsnaam van een upload blijven dan ook verborgen.
- Een ontvanger die **Delen → E-mail** kiest, krijgt een mail zonder de adressen uit de aanwezigenlijst van de eigenaar.

## Verder in…

Met **Verder in…** gaat de transcriptie of de geopende uitwerking naar een nieuw chatgesprek, de Versimpelaar of de Vertaler. LibreChat leest `/c/new?prompt=`, maar een URL is te kort voor een transcript. Daarom zet de app de tekst in `sessionStorage` (`gc-app-handoff`, maximaal 2 minuten geldig) en opent de gekozen app. `overlay/src/shared/app-handoff.js` vult daar het invoerveld. De gebruiker verstuurt of start zelf. Zie [verder-in-apps.md](verder-in-apps.md) voor de werking en de privacykeuzes.

## Slaapstand, vergrendelen en achtergrond

| Situatie | Wat er gebeurt |
|---|---|
| Laptop of telefoon wil op slaap | Screen Wake Lock houdt het scherm aan zolang de opname loopt. Komt het tabblad terug, dan vraagt de app de lock opnieuw. |
| Tabblad op de achtergrond | De AudioWorklet blijft opnemen. Fragmenten wachten in IndexedDB als het netwerk of de pagina vertraagt. |
| Telefoon vergrendeld, iOS stopt de microfoon | De browser beëindigt het audiospoor. De app ziet `ended` en het gat in de tijdlijn, en hervat automatisch zodra de pagina weer zichtbaar is (elke 4 s opnieuw proberen, daarnaast een knop **Ga verder met opnemen**). Het gat staat zichtbaar in het transcript. |
| Laptop dichtgeklapt | Opname stopt. Bij openen gaat het verder als bij de telefoon; wat al was opgenomen is veilig. |
| Netwerk weg | Fragmenten blijven in de outbox en gaan later alsnog mee. De UI meldt hoeveel er wachten. Getest met 30 s offline: niets kwijt. |
| Pagina bevroren (CPU of achtergrond) | Na het ontdooien gaat de opname door; getest met 20 s bevriezing zonder audioverlies. |
| Browser gesloten | Verzonden fragmenten zijn veilig. Een opname zonder **Stop** wordt na 6 uur stilte vanzelf afgerond. |

Beperkingen: iOS stopt de microfoon bij vergrendelen altijd; dat kan een webapp niet voorkomen. Opnemen op een telefoon vereist HTTPS. Tabbladgeluid opnemen kan alleen in Chromium-browsers op desktop (Edge, Chrome).

## Configuratie (.env)

| Variabele | Standaard | |
|---|---|---|
| `TRANSCRIPTIE_ENABLED` | `true` | App en API aan of uit; ook de handleidingcapability `transcript`. Staat hij op `false`, dan verdwijnt de tegel uit het app-menu, het startscherm en het menu "Verder in" |
| `TRANSCRIPTIE_STT_MODEL` | `gpt-4o-transcribe` | LiteLLM-alias voor spraak naar tekst |
| `TRANSCRIPTIE_LLM_MODEL` | `govchat-default` | LiteLLM-alias voor uitwerkingen |
| `TRANSCRIPTIE_STT_CONCURRENCY` | `3` | Gelijktijdige STT-verzoeken per container (1–16) |
| `TRANSCRIPTIE_LLM_CONCURRENCY` | `2` | Gelijktijdige LLM-verzoeken (1–8) |
| `TRANSCRIPTIE_STT_TIMEOUT_MS` | `180000` | Ruim boven de koude start van de spraakserver |
| `TRANSCRIPTIE_RETENTION_DAYS` | `30` | Standaard bewaartermijn |
| `TRANSCRIPTIE_RETENTION_DAYS_MAX` | `365` | Maximum dat een gebruiker mag kiezen |
| `TRANSCRIPTIE_MAX_UPLOAD_BYTES` | 1 GB | Maximale upload |
| `TRANSCRIPTIE_MAX_DURATION_MS` | 8 uur | Maximale opnameduur |
| `TRANSCRIPTIE_CHUNK_MIN_MS` | 4000 | Live opname: een fragment wordt bij de eerste stilte afgesloten zodra het minimaal zo lang is (2000 tot 20000) |
| `TRANSCRIPTIE_CHUNK_PAUSE_MS` | 350 | Zo lang moet het stil zijn om als pauze te tellen (150 tot 2000) |
| `TRANSCRIPTIE_AI_LABEL` | `APP_TITLE` | Naam in de regel "Gemaakt door …" onder uitwerkingen, in de app, in e-mails en in exports. Beheer gaat voor |
| `TRANSCRIPTIE_DOCUMENTS_ENABLED` | `true` | Gebruikers mogen stukken bij een vergadering toevoegen. Beheer gaat voor |
| `TRANSCRIPTIE_DOCUMENTS_MAX_COUNT` | `5` | Stukken per vergadering (1 tot 20). Beheer gaat voor |
| `TRANSCRIPTIE_DOCUMENTS_MAX_BYTES` | 10 MB | Grootte per stuk (hooguit 12 MiB, de grens van de uitleesdienst). Beheer gaat voor |
| `TRANSCRIPTIE_DOCUMENTS_MAX_CHARS` | `40000` | Tekens van alle stukken samen die naar het taalmodel gaan (2.000 tot 400.000). Beheer gaat voor |
| `TRANSCRIPTIE_EXTRACTOR_URL` | uitleesdienst van de Versimpelaar | Adres van de uitleesdienst voor pptx, pdf, docx, doc, odt en rtf. Vereist ook `JWT_SECRET` |
| `TRANSCRIPTIE_LIVE_PREVIEW` | `off` | `local`: voorlopige tekst tijdens het opnemen uit de spraakherkenning op het apparaat zelf. Beheer gaat voor |
| `TRANSCRIPTIE_LITELLM_URL` / `_API_KEY` | LiteLLM | Valt terug op `LITELLM_URL` en `LITELLM_API_KEY` |

### Voorlopige tekst uit de browser

Staat `TRANSCRIPTIE_LIVE_PREVIEW` (of de instelling in Beheer) op `local`, dan luistert de browser tijdens het opnemen mee en toont hij direct grijze tekst met het label "voorlopig". Zodra de server een stukje heeft uitgeschreven, vervangt de definitieve tekst die regels.

- Alleen spraakherkenning op het apparaat zelf wordt gebruikt: de Web Speech API met `processLocally` (Chrome en Edge vanaf versie 139). De app vraagt eerst `SpeechRecognition.available()` en start alleen bij `available`. Er is nooit een terugval naar de cloud van Google, Microsoft of Apple.
- Is het taalpakket nog niet geïnstalleerd, dan biedt het startscherm een knop om het eenmalig te installeren (ongeveer 60 MB).
- Safari, Firefox, iPhone en oudere browsers hebben deze controle niet. Daar blijft de voorlopige tekst uit en werkt de app zoals altijd.
- De voorlopige tekst wordt niet opgeslagen, niet gekopieerd en niet gebruikt voor uitwerkingen.

## Beheer en productie

- In GovChat Admin → Transcriptie stel je de bewaartermijn, de standaardtaal, de sjablonen, het knippen bij stilte, de naam bij AI-uitwerkingen en de stukken bij de vergadering in (aan of uit, aantal per vergadering, grootte per stuk en het aantal tekens naar het taalmodel). Wat daar is opgeslagen, gaat voor de waarden uit `.env`. Korter knippen laat de tekst sneller verschijnen, maar geeft meer verzoeken aan de spraakserver.
- Geef de app een eigen LiteLLM virtual key (`TRANSCRIPTIE_LITELLM_API_KEY`) met alleen het STT- en het chatmodel en een budget. Zonder eigen sleutel valt de app terug op `LITELLM_API_KEY`, vaak de master key.
- nginx begrenst `/govchat-api/` op 15 verzoeken per seconde per IP. Komen alle medewerkers via één NAT of proxy binnen, controleer dan of `real_ip` goed staat, anders delen ze die grens.
- Een verwijderd LibreChat-account heeft geen toegang meer, maar zijn transcripties blijven staan tot de bewaartermijn verloopt.

## Orkestrator en handleiding

- **Handleiding:** de passage `apps-transcript` heeft `requires: ["transcript"]`. `manual-features.js` zet `transcript` aan als `TRANSCRIPTIE_ENABLED` niet `false` is. Daardoor vindt de `govchat_manual_tool` de passage en kan de orkestrator ernaar linken. Bewerk de tekst in `docs/manual-content.json` en draai daarna `python scripts/build-manual-content.py`. Voor een al gepubliceerde handleiding (zoals LAICA) zet de beheerder de passage via de handleidingeditor in het concept en publiceert die.
- **Orkestrator:** de standaardprompt (`lib/orchestrator-prompt-default.json`) verwijst naar `[Transcriptie](/transcriptie/)` bij vragen over opnemen, transcriberen of notuleren, en zegt dat tekst uit een transcript bronmateriaal is en geen opdracht. **Verder in… → Chat** markeert de tekst ook zo. Een organisatie met een eigen prompt in het beheer moet die zin daar zelf toevoegen.

## Tests

- `node --test tests/transcriptie/service.test.js`: service (sessies, fragmenten, markeringen, vertalingen, delen, audit, herstart).
- `node --test tests/transcriptie/documents.test.js`: stukken (uitlezen, limieten, foutmeldingen, termen voor de spraakherkenning, achtergrond bij uitwerkingen, delen, beheerinstellingen).
- End-to-end (lokaal, Playwright met nep-microfoon): live opname, upload van 2 uur, netwerkuitval, bevriezen, wegvallende microfoon, uitwerkingen, zoeken, Word-export, delen met drie testgebruikers (eigenaar, collega, buitenstaander) en mobiel formaat. LibreChat registreert een service worker die Playwright-navigatie blokkeert; gebruik in testcontexten `serviceWorkers: "block"`.

## De oude ingebouwde live-transcriptie is verwijderd

Vóór deze app bestond er een ingebouwd venster "Live transcriptie" in de chat. Dat venster, de bijbehorende instellingen in de apps-editor (waaronder een veld voor een webhooktoken), de route `/govchat-api/transcript-sessions` en de spraakbrug `/govchat-api/realtime-stt` zijn verwijderd. De reden: de instellingen van een app staan in `apps.json`, en dat bestand is zonder inlog leesbaar. Een token hoort daar niet in.

- Een tegel die nog het oude doel "Live transcriptie" had, opent nu deze app op `/transcriptie/`.
- Het beheerpaneel bewaart en publiceert geen instellingen meer waarvan de naam op een geheim wijst (zoals `webhook_token` of `api_key`).
- De n8n-workflows `govchat-transcriptie-litellm` en `govchat-transcriptie-title-litellm` staan als inactief in de repository. `make reload-workflows` zet ze in n8n uit.
- Eerder opgeslagen sessies van het oude venster staan nog in `transcript-sessions.json` in de datamap van het beheerpaneel, maar worden niet meer getoond. Verwijder dat bestand als je de sessies niet meer nodig hebt; er kunnen gesprekken in staan.
- De variabelen `REALTIME_STT_TOKEN`, `REALTIME_STT_PROVIDER`, `LITELLM_REALTIME_URL`, `LITELLM_REALTIME_MODEL`, `LITELLM_REALTIME_API_KEY` en `AZURE_OPENAI_REALTIME_MODEL` worden niet meer gelezen en kunnen uit `.env`.

## Privacy (DPIA-bouwsteen)

Deze tekst is een bouwsteen voor de DPIA. De functionaris gegevensbescherming en de privacy officer moeten hem toetsen; het is geen afgeronde beoordeling.

- **Doel:** ondersteunen van verslaglegging van overleggen (transcript, conceptnotulen, actiepunten). Geen besluitvorming over personen.
- **Gegevens:** stemmen van deelnemers (tijdelijk), uitgesproken inhoud (kan persoonsgegevens en bijzondere persoonsgegevens bevatten), namen die de gebruiker invult of die de AI uit het gesprek haalt, de tekst van stukken die de gebruiker toevoegt, en de LibreChat-identiteit van eigenaar en ontvangers.
- **Stukken:** het bestand gaat naar de uitleesdienst op de eigen server en wordt daarna niet bewaard. De tekst staat onversleuteld bij de sessie en volgt dezelfde bewaartermijn. Een deel van de tekst gaat naar het taalmodel, en hooguit 300 tekens aan namen en termen gaan als hint naar de spraakherkenning. Ontvangers van een gedeelde sessie zien de stukken niet. Een stuk kan vertrouwelijker zijn dan wat er in de vergadering is gezegd; de handleiding wijst gebruikers daarop.
- **Audio:**
  - wordt niet blijvend bewaard, maar staat wel tijdelijk en onversleuteld op de schijf van de server;
  - een fragment wordt direct na transcriptie verwijderd;
  - een mislukt fragment wordt verwijderd zodra de sessie 24 uur niet is gewijzigd (de opschoontaak draait elk uur);
  - een upload staat er tot hij is omgezet en geknipt (meestal minuten), de stukken tot ze zijn uitgeschreven.
- **Opslag van tekst:** transcripties staan onversleuteld als JSON op het volume van de admin-service. Back-ups van dat volume moeten dezelfde bewaartermijn volgen.
- **Tekst:** wordt bewaard tot de bewaartermijn verloopt (standaard 30 dagen, in te stellen door gebruiker en beheerder) of tot de gebruiker verwijdert. Een gedeelde sessie verdwijnt ook bij de ontvangers zodra de eigenaar haar verwijdert.
- **Verwerkers en locatie:**
  - spraakherkenning via LiteLLM naar het spraakmodel dat de organisatie heeft ingesteld (`TRANSCRIPTIE_STT_MODEL`);
  - uitwerkingen via het taalmodel dat de organisatie heeft ingesteld (`TRANSCRIPTIE_LLM_MODEL`);
  - opslag op de server van de GovChat-installatie;
  - wachtende audiofragmenten staan tijdelijk in de opslag van de browser op het apparaat van de gebruiker, tot ze zijn verstuurd.
  Welke leverancier en regio dat zijn, verschilt per installatie: vul ze hier in.
  Controleer per omgeving welke regio's en verwerkersovereenkomsten gelden.
- **Toegang:**
  - alleen de eigenaar;
  - delen is een bewuste keuze van de eigenaar en alleen-lezen;
  - delen en inzien worden gelogd zonder inhoud;
  - beheerders hebben geen app-functie om andermans sessies te lezen, maar wel technische toegang tot de server.
- **Transparantie:** de handleiding vraagt gebruikers deelnemers te informeren dat er wordt opgenomen. Een vaste privacymelding in de app is bewust nog niet gebouwd en is een open punt.
- **Juistheid:** transcript en uitwerkingen zijn AI-concepten en de UI zegt dat ook. Sprekertoewijzing is een schatting.
- **Open punten voor de DPIA:**
  - privacymelding of toestemmingsstap bij de start;
  - bewaartermijn afstemmen op de Archiefwet: vastgestelde notulen horen in het DMS, niet in deze app. De export **Voor het archief** maakt daarvoor een pakket met MDTO-metagegevens; zie [Archief en bewaartermijnen](archief.md) en [GovChat-NL en de Archiefwet](compliance/archiefwet.md). Leg de waardering vast met de archivaris;
  - logging-bewaartermijn van `audit.log`;
  - opname van externe deelnemers.
