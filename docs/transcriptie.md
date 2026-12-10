# Transcriptie: vergaderingen opnemen, uitschrijven en notuleren

De app Transcriptie zet een vergadering, interview of dictaat om in tekst en maakt daar notulen, een actielijst, besluiten, een samenvatting of een vertaling van. Gebruikers openen **/transcriptie/** of **Apps → Transcriptie** en gebruiken hun bestaande LibreChat-account. De app maakt geen LibreChat-gesprek aan, behalve als de gebruiker zelf **Open in chat** kiest.

Dit document is voor ontwikkelaars en beheerders. De gebruikersuitleg staat in de handleidingpassage `apps-transcript` (`docs/manual-content.json`).

## Functies

| Functie | Kort |
|---|---|
| Live opname | Microfoon (laptop en telefoon) of **Online vergadering**: tabblad- of schermgeluid (Teams, Zoom, Webex in de browser) gemengd met de eigen microfoon. |
| Upload | mp3, m4a, wav, mp4, webm, ogg en meer; tot 1 GB en 8 uur (instelbaar). De server knipt met ffmpeg in stukken. |
| Live tekst | Elk fragment (ca. 20 s, geknipt op stiltes) verschijnt zodra het is uitgeschreven. |
| Markeren | Tijdens de opname: Besluit, Actiepunt, Belangrijk, met optionele notitie. Uitwerkingen gebruiken de markeringen. |
| Uitwerkingen | Notulen, actielijst, besluitenlijst, samenvatting, kernpunten en eigen sjablonen. Lange vergaderingen gaan via map-reduce. |
| Vraag het | Vragen stellen over één vergadering. |
| Vertalen | Transcript of uitwerking naar Engels, Duits, Frans, Nederlands, Spaans, Pools, Arabisch, Oekraïens of Turks. |
| Sprekers | De AI schat sprekerwissels; de gebruiker geeft sprekers een naam. Geen stemherkenning. |
| Historie en zoeken | Zoeken in titels, transcripten, uitwerkingen en markeringen, met fragment en sprong naar de vindplaats. |
| Export | Word (docx), Markdown, tekst, SRT/VTT; kopiëren met opmaak; mailto-concept; native delen op mobiel. |
| Open in chat | Zet transcript of uitwerking in een nieuw chatgesprek (via sessionStorage, zie onder). |
| Delen | Alleen-lezen delen met collega's of iedereen in de installatie, zoals in de promptbibliotheek. Standaard privé. |
| Vooraf invullen | Titel, aanwezigen, agenda en woordenlijst zijn optioneel, ingeklapt en achteraf aan te vullen. Starten is één klik. |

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
        │
LiteLLM  /v1/audio/transcriptions (TRANSCRIPTIE_STT_MODEL)
         /v1/chat/completions      (TRANSCRIPTIE_LLM_MODEL)
```

### Opslag

`<DATA_DIR>/transcriptie/<userId>/<sessionId>/session.json` bevat metadata, segmenten, markeringen, uitwerkingen en deelinstellingen. In de map `audio/` staan alleen fragmenten die nog wachten of mislukt zijn:

- Een fragment wordt verwijderd zodra het is uitgeschreven.
- Een mislukt fragment blijft maximaal 24 uur staan, zodat **Opnieuw proberen** kan.
- Een upload wordt na het knippen verwijderd.

Andere bestanden:

- `admin-settings.json`: standaardtaal, bewaartermijn en standaardsjablonen.
- `audit.log`: JSON-regels voor delen en inzien.

De bewaartermijn staat standaard op 30 dagen (`TRANSCRIPTIE_RETENTION_DAYS`). Gebruikers kunnen die zelf instellen tot het maximum (`TRANSCRIPTIE_RETENTION_DAYS_MAX`, standaard 365 dagen). Daarna ruimt een opschoontaak de sessie op.

### Wachtrijen

- **STT:** `TRANSCRIPTIE_STT_CONCURRENCY` (standaard 3) gelijktijdige transcriptieverzoeken per admin-container, met herhaalpogingen en backoff. Na een herstart pakt de service wachtende fragmenten weer op.
- **LLM:** `TRANSCRIPTIE_LLM_CONCURRENCY` (standaard 2). Transcripten langer dan `llmPartChars` (60.000 tekens) worden in delen samengevat en daarna samengevoegd.
- **Model:** reasoning-modellen (zoals gpt-6-luna) krijgen `max_completion_tokens` met marge, niet `max_tokens`.
- **Opwarmen:** opent iemand de app terwijl de spraakserver koud is, dan stuurt de app één seconde stilte (`POST /warmup`, hooguit elke 2 minuten). Bij scale-to-zero op Azure Container Apps scheelt dat ruim een minuut wachten. De UI meldt dat de eerste tekst langer kan duren.

## API

Basis: `/govchat-api/transcriptie`. Authenticatie gaat met de LibreChat-refreshcookie (geverifieerd met `JWT_REFRESH_SECRET`) of een Bearer-token. Muterende verzoeken vanaf een andere origin worden geweigerd.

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
| `POST /sessions/:id/retry` | Mislukte fragmenten opnieuw |
| `POST /sessions/:id/upload` | Gestreamde upload, header `x-filename` |
| `POST /sessions/:id/outputs/:kind` | Uitwerking maken (`notulen`, `actielijst`, `vraag`, `vertaal_<bron>_<taal>`, …) |
| `PUT /sessions/:id/shares` | Delen instellen (alleen de eigenaar) |
| `GET /sessions/:id/export?format=` | `docx`, `md`, `txt`, `srt` of `vtt` |
| `DELETE /sessions/:id` | Sessie en audio verwijderen |

De beheerder stelt standaardsjablonen, standaardtaal en bewaartermijn in op `/transcriptie-editor` (`GET/PUT /api/admin/transcriptie/settings`).

## Delen

Delen werkt zoals de promptbibliotheek van LibreChat:

- Standaard is alles privé. Alleen de eigenaar deelt, wijzigt of trekt in.
- Ontvangers kies je met de personenzoeker van LibreChat (`/api/permissions/search-principals`) of met **Iedereen in deze omgeving**.
- **Wat** deel je: alles (transcriptie en uitwerkingen) of alleen de uitwerkingen. Bij alleen uitwerkingen krijgt de ontvanger geen segmenten, markeringen of zoektreffers in het transcript.
- Ontvangers kunnen lezen en exporteren. Ze kunnen niet wijzigen, verwijderen, doordelen of **Vraag het** gebruiken. Vraag-antwoorden, context, woordenlijst en de lijst van ontvangers blijven verborgen.
- `audit.log` legt elke deelwijziging vast (`action: share`, met toegevoegd en verwijderd). Inzien en exporteren door een ontvanger wordt hooguit één keer per uur per gebruiker, sessie en actie gelogd. Er komt geen inhoud in het log.

## Open in chat

LibreChat leest `/c/new?prompt=`, maar een URL is te kort voor een transcript. Daarom zet de app de tekst in `sessionStorage` (`gc-tr-chat-handoff`, maximaal 2 minuten geldig) en navigeert naar `/c/new`. `overlay/src/shared/transcript-handoff.js` vult daar het invoerveld. De gebruiker verstuurt zelf.

## Slaapstand, vergrendelen en achtergrond

| Situatie | Wat er gebeurt |
|---|---|
| Laptop of telefoon wil op slaap | Screen Wake Lock houdt het scherm aan zolang de opname loopt. Komt het tabblad terug, dan vraagt de app de lock opnieuw. |
| Tabblad op de achtergrond | De AudioWorklet blijft opnemen. Fragmenten wachten in IndexedDB als het netwerk of de pagina vertraagt. |
| Telefoon vergrendeld, iOS stopt de microfoon | De browser beëindigt het audiospoor. De app ziet `ended` en het gat in de tijdlijn, en hervat automatisch zodra de pagina weer zichtbaar is (elke 4 s opnieuw proberen, daarnaast een knop **Opname hervatten**). Het gat staat zichtbaar in het transcript. |
| Laptop dichtgeklapt | Opname stopt. Bij openen gaat het verder als bij de telefoon; wat al was opgenomen is veilig. |
| Netwerk weg | Fragmenten blijven in de outbox en gaan later alsnog mee. De UI meldt hoeveel er wachten. Getest met 30 s offline: niets kwijt. |
| Pagina bevroren (CPU of achtergrond) | Na het ontdooien gaat de opname door; getest met 20 s bevriezing zonder audioverlies. |
| Browser gesloten | Verzonden fragmenten zijn veilig. Een opname zonder **Stop** wordt na 6 uur stilte vanzelf afgerond. |

Beperkingen: iOS stopt de microfoon bij vergrendelen altijd; dat kan een webapp niet voorkomen. Opnemen op een telefoon vereist HTTPS. Tabbladgeluid opnemen kan alleen in Chromium-browsers op desktop (Edge, Chrome).

## Configuratie (.env)

| Variabele | Standaard | |
|---|---|---|
| `TRANSCRIPTIE_ENABLED` | `true` | App en API aan of uit; ook de handleidingcapability `transcript` |
| `TRANSCRIPTIE_STT_MODEL` | `gpt-4o-transcribe` | LiteLLM-alias voor spraak naar tekst |
| `TRANSCRIPTIE_LLM_MODEL` | `govchat-default` | LiteLLM-alias voor uitwerkingen |
| `TRANSCRIPTIE_STT_CONCURRENCY` | `3` | Gelijktijdige STT-verzoeken per container (1–16) |
| `TRANSCRIPTIE_LLM_CONCURRENCY` | `2` | Gelijktijdige LLM-verzoeken (1–8) |
| `TRANSCRIPTIE_STT_TIMEOUT_MS` | `180000` | Ruim boven de koude start van de spraakserver |
| `TRANSCRIPTIE_RETENTION_DAYS` | `30` | Standaard bewaartermijn |
| `TRANSCRIPTIE_RETENTION_DAYS_MAX` | `365` | Maximum dat een gebruiker mag kiezen |
| `TRANSCRIPTIE_MAX_UPLOAD_BYTES` | 1 GB | Maximale upload |
| `TRANSCRIPTIE_MAX_DURATION_MS` | 8 uur | Maximale opnameduur |
| `TRANSCRIPTIE_LITELLM_URL` / `_API_KEY` | LiteLLM | Valt terug op `LITELLM_URL` en `LITELLM_API_KEY` |

## Orkestrator en handleiding

- **Handleiding:** de passage `apps-transcript` heeft `requires: ["transcript"]`. `manual-features.js` zet `transcript` aan als `TRANSCRIPTIE_ENABLED` niet `false` is. Daardoor vindt de `govchat_manual_tool` de passage en kan de orkestrator ernaar linken. Bewerk de tekst in `docs/manual-content.json` en draai daarna `python scripts/build-manual-content.py`. Voor een al gepubliceerde handleiding (zoals LAICA) zet de beheerder de passage via de handleidingeditor in het concept en publiceert die.
- **Orkestrator:** de standaardprompt (`lib/orchestrator-prompt-default.json`) verwijst naar `[Transcriptie](/transcriptie/)` bij vragen over opnemen, transcriberen of notuleren. Een organisatie met een eigen prompt in het beheer moet die zin daar zelf toevoegen.

## Tests

- `node --test tests/transcriptie/service.test.js`: service (sessies, fragmenten, markeringen, vertalingen, delen, audit, herstart).
- End-to-end (lokaal, Playwright met nep-microfoon): live opname, upload van 2 uur, netwerkuitval, bevriezen, wegvallende microfoon, uitwerkingen, zoeken, Word-export, delen met drie testgebruikers (eigenaar, collega, buitenstaander) en mobiel formaat. LibreChat registreert een service worker die Playwright-navigatie blokkeert; gebruik in testcontexten `serviceWorkers: "block"`.

## Privacy (DPIA-bouwsteen)

Deze tekst is een bouwsteen voor de DPIA. De functionaris gegevensbescherming en de privacy officer moeten hem toetsen; het is geen afgeronde beoordeling.

- **Doel:** ondersteunen van verslaglegging van overleggen (transcript, conceptnotulen, actiepunten). Geen besluitvorming over personen.
- **Gegevens:** stemmen van deelnemers (tijdelijk), uitgesproken inhoud (kan persoonsgegevens en bijzondere persoonsgegevens bevatten), namen die de gebruiker invult of die de AI uit het gesprek haalt, en de LibreChat-identiteit van eigenaar en ontvangers.
- **Audio:**
  - wordt niet bewaard;
  - een fragment wordt direct na transcriptie verwijderd;
  - een mislukt fragment wordt uiterlijk na 24 uur verwijderd;
  - een upload wordt na het knippen verwijderd.
- **Tekst:** wordt bewaard tot de bewaartermijn verloopt (standaard 30 dagen, in te stellen door gebruiker en beheerder) of tot de gebruiker verwijdert. Een gedeelde sessie verdwijnt ook bij de ontvangers zodra de eigenaar haar verwijdert.
- **Verwerkers en locatie:**
  - spraakherkenning via LiteLLM naar het geconfigureerde model (lokaal: whisper-turbo op Azure Container Apps);
  - uitwerkingen via het geconfigureerde taalmodel (Azure AI Foundry, Sweden Central);
  - opslag op de server van de GovChat-installatie.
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
  - bewaartermijn afstemmen op de archiefwet (vastgestelde notulen horen in het DMS, niet in deze app);
  - logging-bewaartermijn van `audit.log`;
  - opname van externe deelnemers.
