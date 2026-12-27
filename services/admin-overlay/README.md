# GovChat Admin: het beheerpaneel van GovChat-NL

Deze component levert het beheerpaneel **GovChat Admin** en de serverkant van de apps. Hij draait als de container `govchat-overlay-admin` naast LibreChat.

Wat hij doet:

- **Beheerpaneel.** Een webinterface waarin de beheerder de assistent, de apps, de handleiding en de kennisbank instelt, zonder een image opnieuw te bouwen.
- **Serverkant van de apps.** De Versimpelaar, de Vertaler, Vergelijken en Transcriptie halen hier hun gegevens op en slaan hier het werk van gebruikers op.
- **Hulpmiddelen van de assistent.** Grafieken, procesdiagrammen, Office-documenten, nieuws, feestdagen, wetten en datum en tijd lopen via deze service. De assistent haalt hier ook zijn instellingen op, zoals de naam, de vaste instructie en de modelkeuze.
- **Publiceren.** Wat de beheerder opslaat, zet de service als bestand klaar voor de chat en de apps. Een herstart is meestal niet nodig.

Zonder deze container werkt de assistent in de chat niet, en de apps ook niet. Start hem dus mee bij een normale installatie.

> [!NOTE]
> GovChat-NL is een referentie-implementatie. Je richt zelf de beveiliging, de back-ups en de toegang in voordat je het in productie neemt. Zie de [README in de hoofdmap](../../README.md).

## Starten

Je start GovChat Admin met de `docker-compose.yml` in de hoofdmap van de repository, met het profiel `admin-overlay`:

```sh
docker compose --env-file .env --profile admin-overlay up -d
```

Het paneel staat daarna op `http://127.0.0.1:3002` (poort instelbaar met `GOVCHAT_OVERLAY_ADMIN_PORT`). Het luistert alleen op de server zelf. Bereik het via een SSH-tunnel of via een beheeringang met eigen authenticatie; zie [toegang via een proxy](admin/PROXY-ACCESS.md).

De installatiestappen voor de hele stack staan in de [README in de hoofdmap](../../README.md).

## Wat staat waar?

| Pad | Wat het is |
| --- | --- |
| [`admin/`](admin/) | De service: `server.js`, de logica in `lib/` en de pagina's van het paneel in `views/`. Alleen deze map wordt gebouwd. |
| [`../../overlay/`](../../overlay/) | De schermen van de apps en de aanvullingen op de chat, en de standaardinhoud in `overlay/defaults/`. |
| Bestanden in deze map (`loader.js`, `custom.css`, `apps.json`, `help-content.json`, `docker-compose.govchat.yaml`, `sync-config.sh`) en [`admin/defaults/`](admin/defaults/) | Horen bij de eerdere variant voor Open WebUI. De huidige stack gebruikt ze niet. |

De service bewaart zijn gegevens in twee mappen onder de datamap (`GOVCHAT_DATA_ROOT`): `overlay/data` voor instellingen en het werk van gebruikers, en `overlay/publish` voor wat de chat en de apps mogen lezen. Neem beide mee in de back-up.

## Pagina's van het paneel

| Pagina | Wat stel je er in |
| --- | --- |
| Dashboard | Overzicht, en de standaardtaal voor spraak-naar-tekst |
| Handleiding | De ingebouwde handleiding voor gebruikers |
| Documenten | De kennisbank en de bronnen in de chat |
| Apps | De apps in het appmenu en op het startscherm |
| Crawler | Welke overheidswebsites automatisch worden ingelezen |
| Ingesthistorie | Overzicht van wat er aan bronnen is verwerkt |
| Orchestrator | De assistent: naam, vaste instructie, modelkeuze, hulpmiddelen en limieten voor bijlagen |
| Beleidskompas | Stappen, documenten en versies van het Beleidskompas |
| Transcriptie | Bewaartermijn, standaardtaal, sjablonen en stukken bij een vergadering. Zie [docs/transcriptie.md](../../docs/transcriptie.md) |
| Vertaler | Talen, standaardkeuzes, limieten en bewaartermijn. Zie [docs/vertaler.md](../../docs/vertaler.md) |
| Vergelijken | De app aanzetten, de koppen van de was-wordt-tabel, de toelichting door AI, limieten en bewaartermijn. Zie [docs/vergelijken.md](../../docs/vergelijken.md) |
| Office-documenten | Word, PowerPoint en Excel, met sjablonen. Zie [docs/office-documenten.md](../../docs/office-documenten.md) |
| Gebruik | Gebruik en kosten per maand, met CSV-export. Zie [docs/inzicht-gebruik.md](../../docs/inzicht-gebruik.md) |
| Waardering | Duim omhoog en omlaag per week en per onderdeel. Zie [docs/inzicht-waardering.md](../../docs/inzicht-waardering.md) |
| Foutmeldingen | Een fout opzoeken met de referentiecode uit een melding. Zie [docs/referentiecodes.md](../../docs/referentiecodes.md) |

De Versimpelaar heeft geen eigen pagina. Die stel je in met `VERSIMPELAAR_*` in `.env`; zie [docs/versimpelaar.md](../../docs/versimpelaar.md).

Bijna elke instelling heeft een omgevingsvariabele als standaard. Wat je in het paneel opslaat, gaat voor. Let op: sommige pagina's slaan een heel blok in één keer op. Daarna gelden voor dat hele blok de waarden uit het paneel, ook voor velden die je niet hebt aangepast.

## Meer over enkele instellingen

- **Handleiding bewerken** — WYSIWYG editor met rich text toolbar, emoji picker, secties en subsecties toevoegen/verwijderen
- **Apps configureren** — Apps toevoegen, verwijderen, herschikken met emoji picker en target type (navigate/iframe/blank/versimpelaar)
- **App Launcher aan/uit** — Toggle om de app launcher knop te verbergen
- **Startscherm** — Titel en ondertitel, het vraagveld met voorbeeldvragen, het blok "Je opgeslagen opdrachten" (standaard uit), het blok "Begin met een document" (standaard uit), het blok "Onderwerpen die je volgt" (standaard uit) met de vraag die de chat krijgt, het blok "Actielijsten uit je vergaderingen" (standaard uit), het blok "Verder waar je was" en de tegels met hun volgorde (Apps). Elke instelling heeft een `GOVCHAT_START_*`-variabele als standaard; wat je hier opslaat gaat voor. Zie [docs/apps-en-startscherm.md](../../docs/apps-en-startscherm.md)
- **Spraak-naar-tekst** — Standaardtaal voor de microfoonknop in de chat (Dashboard). Standaard Nederlands; gaat vóór `GOVCHAT_STT_DEFAULT_LANGUAGE`. Zie [docs/speech-to-text-language.md](../../docs/speech-to-text-language.md)
- **Rondleiding** — Rondleiding voor nieuwe gebruikers in de chat, met controlevragen over werken met AI aan het einde (Dashboard). Kies of ze vanzelf start bij het eerste bezoek, alleen op verzoek beschikbaar is of uit staat, en of de vragen erbij horen. De service onthoudt per gebruiker welke stappen hij heeft gehad (`overlay/data/private/tour-progress.json`, zonder naam of e-mailadres), zodat de rondleiding niet terugkomt op een ander apparaat en een nieuwe functie alleen een korte uitleg krijgt. Na een update toont ze bij **Wat is er nieuw** eenmalig de nieuwe functies die voor de gebruiker aan staan, met een voorbeeldvraag die hij met één klik in het invoerveld zet. Gaat vóór `GOVCHAT_TOUR_MODE`, `GOVCHAT_TOUR_QUIZ` en `GOVCHAT_TOUR_WHATS_NEW`. Via **Teksten, controlevragen en Wat is er nieuw aanpassen** schrijf je eigen teksten per stap, eigen vragen en eigen voorbeeldvragen, en zet je de standaardteksten terug. Onder **Meer leren over AI** zet je links naar leeraanbod, die na de controlevragen en in de handleiding verschijnen (gaat vóór `GOVCHAT_LEARNING_LINKS`, zie [docs/leeraanbod-ai.md](../../docs/leeraanbod-ai.md)). Zie [docs/rondleiding.md](../../docs/rondleiding.md)
- **Bronnen in de chat** — Bronnen uit de kennisbank als klikbaar kaartje met leespaneel, en het echte bestand (PDF) in dat paneel (Documenten). Beide standaard ingeschakeld; gaan vóór `DOCUMENT_LIBRARY_SOURCE_LINKS` en `DOCUMENT_LIBRARY_SOURCE_ORIGINALS`. Zie [docs/kennisbank-bronnen-in-chat.md](../../docs/kennisbank-bronnen-in-chat.md).
- **Toegang** — Bepaal per app welke groepen (bijvoorbeeld uit Entra ID) en losse gebruikers hem mogen gebruiken. Standaard mag iedereen die is ingelogd alles. De `GOVCHAT_APP_ACCESS_*`-variabelen zijn de standaard; wat je hier opslaat gaat voor en werkt zonder herstart. Zie [docs/toegang-tot-apps.md](../../docs/toegang-tot-apps.md)
- **Vertaler** — Talen, standaard doeltaal en aanspreekvorm, beschermde woorden, model, limieten en bewaartermijn van de Vertaler-app. Elke instelling heeft een `VERTALER_*`-variabele als standaard; wat je hier opslaat gaat voor en werkt zonder herstart. De pagina toont per instelling waar de waarde vandaan komt. Zie [docs/vertaler.md](../../docs/vertaler.md)
- **Vergelijken** — De app waarmee medewerkers twee versies van een document vergelijken in een was-wordt-tabel: aan of uit, de koppen van de kolommen, de toelichting door AI (aan of uit, model, maximum aantal wijzigingen), limieten en bewaartermijn. Elke instelling heeft een `VERGELIJKEN_*`-variabele als standaard; wat je hier opslaat gaat voor en werkt zonder herstart.
- **Anonimiseren** — Aan/uit, verwijzing vanuit de orkestrator, de schakelaar *Persoonsgegevens verbergen* in de chat (uit, door de gebruiker te kiezen of altijd aan; [docs/persoonsgegevens-verbergen.md](../../docs/persoonsgegevens-verbergen.md)), soorten gegevens die de app voorstelt, namen en woorden die leesbaar blijven, tekstherkenning op scans, Word-documenten, tweede controle door een taalmodel, uitvoer van de gelakte PDF (balk, legenda) en de eindcontrole daarop, limieten en bewaartermijn van de Anonimiseren-app. Elke instelling heeft een `ANONIMISEREN_*`-variabele als standaard; wat je hier opslaat gaat voor en werkt zonder herstart. De pagina toont of de detectieservice bereikbaar is. Zie [docs/anonimiseren.md](../../docs/anonimiseren.md)
- **Gebruik** — Per maand het aantal actieve gebruikers, gesprekken en vragen, het gebruik per app en per hulpmiddel, en de tokens en geschatte kosten per model uit LiteLLM. Te downloaden als CSV. Alleen totalen; groepen met minder gebruikers dan de minimale groepsgrootte worden niet getoond. Leest de gesprekkendatabase met hetzelfde leesaccount als Waardering, en de kosten met een eigen leessleutel voor LiteLLM (`GOVCHAT_USAGE_LITELLM_KEY`, alleen via de omgeving). Gaat vóór `GOVCHAT_USAGE_INSIGHTS_ENABLED`, `GOVCHAT_USAGE_INSIGHTS_MONTHS` en `GOVCHAT_INSIGHTS_MIN_GROUP`. Zie [docs/inzicht-gebruik.md](../../docs/inzicht-gebruik.md)
- **Waardering** — Hoe vaak gebruikers een antwoord met duim omhoog of omlaag waarderen, per week en uitgesplitst naar model, app en hulpmiddel, met een markering bij elke wijziging aan de assistent. Alleen tellingen; groepen met minder gebruikers dan de minimale groepsgrootte worden niet getoond. Leest LibreChat's database met een account dat alleen mag lezen (`GOVCHAT_INSIGHTS_MONGO_URI`, alleen via de omgeving). Gaat vóór `GOVCHAT_FEEDBACK_INSIGHTS_ENABLED`, `GOVCHAT_INSIGHTS_MIN_GROUP` en `GOVCHAT_FEEDBACK_INSIGHTS_WEEKS`. Zie [docs/inzicht-waardering.md](../../docs/inzicht-waardering.md). Op dezelfde pagina staan de instellingen voor feedbacksuggesties in de chat (`GOVCHAT_FEEDBACK_SUGGESTIONS_ENABLED`, `GOVCHAT_FEEDBACK_SUGGESTIONS_MAX`); het beheerpaneel publiceert die als `feedback-suggestions.json`. Zie [docs/feedbacksuggesties.md](../../docs/feedbacksuggesties.md)
- **Foutmeldingen** — Zoek een fout op met de referentiecode die een gebruiker bij een melding noemt, bekijk de laatste fouten, en kies of gebruikers de code zien en hoe lang het foutregister bewaard blijft. Gaat vóór `GOVCHAT_ERROR_REFERENCE_ENABLED` en `GOVCHAT_ERROR_REFERENCE_RETENTION_DAYS`. Het register (`overlay/data/private/error-references.jsonl`) bevat geen gespreksinhoud, namen of adressen. Zie [docs/referentiecodes.md](../../docs/referentiecodes.md)
- **Direct gepubliceerd** — Wijzigingen staan direct klaar voor de chat en de apps, via een gedeelde map

Beveiligd met een wachtwoord via de `GOVCHAT_ADMIN_PASSWORD` environment variable.

### Aanmelden en sessie

- Er is geen ingebouwd wachtwoord. Is `GOVCHAT_ADMIN_PASSWORD` leeg of een bekende voorbeeldwaarde (zoals `changeme`), dan staat aanmelden uit en meldt het aanmeldscherm dat. Stel een lange, unieke waarde in en herstart het beheerpaneel.
- Na twintig mislukte pogingen binnen een kwartier wacht het aanmeldscherm tot dat kwartier voorbij is. De telling geldt voor het hele paneel, omdat alle beheerders achter de proxy hetzelfde adres kunnen hebben.
- De sessie duurt 24 uur en vervalt bij een herstart. De sessiecookie is alleen voor het paneel zelf (`HttpOnly`, `SameSite=Strict`) en krijgt `Secure` zodra het paneel via HTTPS wordt bezocht.
- Wijzigingen worden alleen geaccepteerd vanaf het beheerpaneel zelf. Een andere website, ook op een verwant domein, kan de browser van een beheerder dus niet namens hem laten opslaan. Laat een proxy vóór het paneel daarom de oorspronkelijke `Host`-header doorgeven.
- Het paneel hoort niet aan internet. De Compose-configuratie bindt de poort aan `127.0.0.1`; gebruik een SSH-tunnel of een beheeringang met eigen authenticatie.

## Omgevingsvariabelen

De volledige lijst met uitleg staat in [`.env.example`](../../.env.example). De belangrijkste voor deze service:

| Variabele | Omschrijving | Voorbeeld |
|---|---|---|
| `GOVCHAT_ADMIN_PASSWORD` | Wachtwoord voor het admin panel (verplicht; leeg of een voorbeeldwaarde zet aanmelden uit) | een lange, unieke waarde |
| `GOVCHAT_OVERLAY_CORS_ORIGIN` | Eén herkomst die de leesroutes onder `/api/config` via CORS mag opvragen. Leeg betekent: geen CORS-header | leeg |
| `PUBLIC_BASE_URL` | Het adres waarop gebruikers GovChat-NL openen; nodig voor de apps | `https://chat.organisatie.example` |
| `GOVCHAT_OVERLAY_ADMIN_PORT` | Poort van het paneel op de server (leeg = `3002`) | `3002` |
| `APP_TITLE` | Naam van de applicatie (leeg = `GovChat-NL`) | `GovChat-NL` |
| `GOVCHAT_STT_DEFAULT_LANGUAGE` | Standaardtaal spraak-naar-tekst in de chat (leeg = `nl-NL`, `auto` = browser kiest) | `nl-NL` |
| `GOVCHAT_TOUR_MODE` | Rondleiding voor nieuwe gebruikers: `first-use`, `on-request` of `off` (leeg = `first-use`) | `first-use` |
| `GOVCHAT_TOUR_QUIZ` | Controlevragen over werken met AI aan het einde van de rondleiding (leeg = `true`) | `true` |
| `GOVCHAT_TOUR_WHATS_NEW` | Na een update eenmalig Wat is er nieuw tonen, met voorbeeldvragen (leeg = `true`) | `true` |
| `GOVCHAT_METRICS_ENABLED` | Metrics in het Prometheus-formaat op `/metrics` (alleen met `GOVCHAT_METRICS_TOKEN` als Bearer-sleutel); in het paneel te wijzigen onder Status. Zie [docs/monitoring.md](../../docs/monitoring.md) | `false` |
| `GOVCHAT_METRICS_TOKEN` | Sleutel voor `/metrics`; alleen via de omgeving | leeg |
| `GOVCHAT_LEARNING_LINKS` | Leeraanbod over AI als JSON-lijst met `title`, `description` en `url`; na de rondleiding en in de handleiding (leeg = geen links) | leeg |
| `DOCUMENT_LIBRARY_SOURCE_LINKS` | Klikbare bronnen uit de kennisbank in de chat (leeg = `true`) | `true` |
| `DOCUMENT_LIBRARY_SOURCE_ORIGINALS` | Origineel bestand (echte PDF) tonen in het leespaneel (leeg = `true`) | `true` |
| `GOVCHAT_APP_ACCESS_RULES` | JSON: per app-id de groeps-id's of app-rollen die de app mogen gebruiken (leeg = iedereen) | `{"transcriptie":["00000000-0000-0000-0000-000000000000"]}` |
| `GOVCHAT_APP_ACCESS_USERS` | JSON: per app-id de e-mailadressen van losse gebruikers | `{"transcriptie":["voornaam.achternaam@organisatie.example"]}` |
| `GOVCHAT_APP_ACCESS_CLAIMS` | Claims in het inlogtoken met groepen en rollen (leeg = `groups,roles`) | `groups` |
| `VERTALER_ENABLED` | Vertaler aan of uit (leeg = `true`) | `true` |
| `VERTALER_ORCHESTRATOR_HINT` | De orkestrator wijst in de chat op de Vertaler bij documenten en lange teksten (leeg = `true`) | `true` |
| `VERTALER_LANGUAGES` | Talen die gebruikers kunnen kiezen, minstens twee | `nl,en,de,fr` |
| `VERTALER_DEFAULT_TARGET_LANGUAGE` | Doeltaal die klaarstaat (leeg = `en`) | `en` |
| `VERTALER_DEFAULT_TONE` | Aanspreekvorm: `neutraal`, `formeel` of `informeel` | `neutraal` |
| `VERTALER_DEFAULT_PRESERVED_WORDS` | JSON-lijst met woorden die standaard onvertaald blijven | `["Omgevingsloket"]` |
| `VERTALER_MODEL` | LiteLLM-alias van het model dat vertaalt (leeg = `govchat-default`) | `govchat-default` |
| `VERTALER_MAX_CHARS` | Maximale tekstlengte in tekens | `100000` |
| `VERTALER_CHUNK_CHARS` | Grootte van een tekstdeel in tekens | `4000` |
| `VERTALER_MAX_UPLOAD_BYTES` | Maximale bestandsgrootte in bytes | `10485760` |
| `VERTALER_CONCURRENCY` | Vertalingen tegelijk, alle gebruikers samen | `2` |
| `VERTALER_CHUNK_CONCURRENCY` | Tekstdelen tegelijk per vertaling | `4` |
| `VERTALER_TIMEOUT_MS` | Wachttijd per modelaanroep in milliseconden | `120000` |
| `VERTALER_RETENTION_DAYS` | Bewaartermijn van vertalingen in dagen | `30` |
| `VERTALER_HISTORY_LIMIT` | Maximaal aantal bewaarde vertalingen per gebruiker | `50` |
| `VERTALER_LITELLM_URL`, `VERTALER_LITELLM_API_KEY`, `VERTALER_EXTRACTOR_URL` | Alleen via de omgeving; leeg valt terug op `LITELLM_URL`, `LITELLM_API_KEY` en `VERSIMPELAAR_EXTRACTOR_URL` | |
| `VERGELIJKEN_ENABLED` | Vergelijken aan of uit (leeg = `false`) | `true` |
| `VERGELIJKEN_ORCHESTRATOR_HINT` | De orkestrator wijst in de chat op de app als iemand twee versies wil vergelijken (leeg = `true`) | `true` |
| `VERGELIJKEN_LABEL_OLD` | Kop van de kolom met de oude tekst (leeg = `Was`) | `Huidige tekst` |
| `VERGELIJKEN_LABEL_NEW` | Kop van de kolom met de nieuwe tekst (leeg = `Wordt`) | `Voorgestelde tekst` |
| `VERGELIJKEN_AI_ENABLED` | Gebruikers kunnen per wijziging een toelichting door AI vragen (leeg = `true`) | `false` |
| `VERGELIJKEN_AI_DEFAULT` | Het vinkje voor de toelichting staat vooraf aan (leeg = `false`) | `false` |
| `VERGELIJKEN_MODEL` | LiteLLM-alias van het model dat de toelichting schrijft (leeg = `govchat-default`) | `govchat-default` |
| `VERGELIJKEN_MAX_EXPLAIN_ROWS` | Maximaal aantal wijzigingen met een toelichting per vergelijking | `200` |
| `VERGELIJKEN_CONCURRENCY` | Toelichtingen tegelijk, alle gebruikers samen | `2` |
| `VERGELIJKEN_TIMEOUT_MS` | Wachttijd per modelaanroep in milliseconden | `120000` |
| `VERGELIJKEN_MAX_CHARS` | Maximale tekstlengte per versie in tekens | `200000` |
| `VERGELIJKEN_MAX_UPLOAD_BYTES` | Maximale bestandsgrootte in bytes | `10485760` |
| `VERGELIJKEN_RETENTION_DAYS` | Bewaartermijn van vergelijkingen in dagen | `30` |
| `VERGELIJKEN_HISTORY_LIMIT` | Maximaal aantal bewaarde vergelijkingen per gebruiker | `25` |
| `VERGELIJKEN_LITELLM_URL`, `VERGELIJKEN_LITELLM_API_KEY`, `VERGELIJKEN_EXTRACTOR_URL` | Alleen via de omgeving; leeg valt terug op `LITELLM_URL`, `LITELLM_API_KEY` en `VERSIMPELAAR_EXTRACTOR_URL` | |
| `ANONIMISEREN_ENABLED` | Anonimiseren aan of uit (leeg = `false`) | `true` |
| `ANONIMISEREN_ORCHESTRATOR_HINT` | De orkestrator verwijst in de chat naar de app (leeg = `true`) | `true` |
| `ANONIMISEREN_CHAT_MASK_ENABLED` | Schakelaar *Persoonsgegevens verbergen* in de chat aanbieden (leeg = `false`); zie [docs/persoonsgegevens-verbergen.md](../../docs/persoonsgegevens-verbergen.md) | `true` |
| `ANONIMISEREN_CHAT_MASK_DEFAULT_ON` | De schakelaar staat bij gebruikers standaard aan (leeg = `true`) | `false` |
| `ANONIMISEREN_CHAT_MASK_ALWAYS_ON` | Altijd aan: gebruikers kunnen de schakelaar niet uitzetten (leeg = `false`) | `true` |
| `ANONIMISEREN_DETECT_KINDS` | Soorten gegevens waarvoor de app voorstellen doet | `naam,adres,telefoon,email,bsn,iban` |
| `ANONIMISEREN_KEEP_TERMS` | JSON-lijst met namen en woorden die standaard leesbaar blijven | `["Gedeputeerde Staten"]` |
| `ANONIMISEREN_OCR_ENABLED` | Tekstherkenning op scans en afbeeldingen (leeg = `true`) | `true` |
| `ANONIMISEREN_OCR_LANGUAGES` | Talen voor tekstherkenning, Tesseract-codes (leeg = `nld+eng`) | `nld+eng` |
| `ANONIMISEREN_OFFICE_ENABLED` | Word-documenten aannemen en omzetten naar PDF (leeg = `true`) | `true` |
| `ANONIMISEREN_LLM_ENABLED` | Tweede controle door een taalmodel (leeg = `false`) | `false` |
| `ANONIMISEREN_MODEL` | LiteLLM-alias voor de tweede controle (leeg = `govchat-default`) | `govchat-default` |
| `ANONIMISEREN_OUTPUT_MODE` | Opbouw van de gelakte PDF: `hybride` of `beeld` | `hybride` |
| `ANONIMISEREN_OUTPUT_DPI` | Scherpte van gelakte pagina's in dpi | `200` |
| `ANONIMISEREN_BAR_STYLE` | Uiterlijk van de balk: `zwart` of `wit` | `zwart` |
| `ANONIMISEREN_SHOW_GROUND` | Weigergrond in de balk zetten (leeg = `true`) | `true` |
| `ANONIMISEREN_LEGEND_PAGE` | Legenda van de gebruikte weigergronden als laatste pagina (leeg = `true`) | `true` |
| `ANONIMISEREN_FINAL_CHECK_OCR_PAGES` | Eindcontrole: aantal pagina's dat ook als beeld wordt teruggelezen (0 = niet) | `20` |
| `ANONIMISEREN_MAX_UPLOAD_BYTES` | Maximale bestandsgrootte in bytes | `26214400` |
| `ANONIMISEREN_MAX_PAGES` | Maximaal aantal pagina's per document | `200` |
| `ANONIMISEREN_CONCURRENCY` | Documenten tegelijk in verwerking, alle gebruikers samen | `2` |
| `ANONIMISEREN_TIMEOUT_MS` | Wachttijd per aanroep in milliseconden | `120000` |
| `ANONIMISEREN_RETENTION_DAYS` | Bewaartermijn van documenten in dagen | `14` |
| `ANONIMISEREN_HISTORY_LIMIT` | Maximaal aantal bewaarde documenten per gebruiker | `25` |
| `ANONIMISEREN_SERVICE_URL`, `ANONIMISEREN_SERVICE_TOKEN`, `ANONIMISEREN_LITELLM_URL`, `ANONIMISEREN_LITELLM_API_KEY` | Alleen via de omgeving; adres en gedeeld geheim van de detectieservice, en LiteLLM (leeg valt terug op `LITELLM_URL` en `LITELLM_API_KEY`) | |
| `ALT_TEKSTEN_ENABLED` | Alt-teksten aan of uit (leeg = `false`) | `true` |
| `ALT_TEKSTEN_ORCHESTRATOR_HINT` | De orkestrator verwijst in de chat naar de app (leeg = `true`) | `true` |
| `ALT_TEKSTEN_MODEL` | LiteLLM-alias van een model dat afbeeldingen kan bekijken (leeg = `govchat-default`) | `govchat-default` |
| `ALT_TEKSTEN_EXTERNAL_MODEL` | Het model draait buiten de eigen omgeving; de app toont dan een waarschuwing (leeg = `true`) | `false` |
| `ALT_TEKSTEN_INSTRUCTION` | Eigen schrijfwijzer voor het model (leeg = de ingebouwde regels) | |
| `ALT_TEKSTEN_DEFAULT_CONTEXT` | Plek die vooraf gekozen staat: `website`, `nieuwsbericht`, `rapport` of `social` | `website` |
| `ALT_TEKSTEN_MAX_ALT_CHARS` | Maximale lengte van een korte alt-tekst in tekens (50 tot 500) | `150` |
| `ALT_TEKSTEN_DOCX_ENABLED` | Word-documenten (.docx) aannemen (leeg = `true`) | `true` |
| `ALT_TEKSTEN_PDF_ENABLED` | PDF-bestanden aannemen (leeg = `true`) | `true` |
| `ALT_TEKSTEN_MAX_UPLOAD_BYTES` | Maximale bestandsgrootte in bytes | `26214400` |
| `ALT_TEKSTEN_MAX_IMAGES` | Maximaal aantal afbeeldingen per upload | `100` |
| `ALT_TEKSTEN_MAX_PAGES` | Maximaal aantal pagina's per PDF | `300` |
| `ALT_TEKSTEN_CONCURRENCY` | Uploads tegelijk in verwerking, alle gebruikers samen | `2` |
| `ALT_TEKSTEN_IMAGE_CONCURRENCY` | Afbeeldingen tegelijk naar het model per upload | `3` |
| `ALT_TEKSTEN_TIMEOUT_MS` | Wachttijd per modelaanroep in milliseconden | `90000` |
| `ALT_TEKSTEN_RETENTION_DAYS` | Bewaartermijn van uploads in dagen | `7` |
| `ALT_TEKSTEN_HISTORY_LIMIT` | Maximaal aantal bewaarde uploads per gebruiker | `25` |
| `ALT_TEKSTEN_LITELLM_URL`, `ALT_TEKSTEN_LITELLM_API_KEY` | Alleen via de omgeving; leeg valt terug op `LITELLM_URL` en `LITELLM_API_KEY` | |

De `VERTALER_*`-instellingen (behalve de laatste rij) zijn ook in het admin panel te wijzigen; het paneel gaat voor. Zie [docs/vertaler.md](../../docs/vertaler.md). Hetzelfde geldt voor de `VERGELIJKEN_*`-instellingen; zie [docs/vergelijken.md](../../docs/vergelijken.md).

De `ANONIMISEREN_*`-instellingen (behalve de laatste rij) zijn ook in het admin panel te wijzigen; het paneel gaat voor. De detectieservice start je met `docker-compose.anonimiseren.yml`. Zie [docs/anonimiseren.md](../../docs/anonimiseren.md).

## Privacy

De service draait op de infrastructuur van de organisatie. Tekst en audio uit de apps gaan naar de taal- en spraakmodellen die de organisatie zelf in LiteLLM instelt; de organisatie bepaalt daarmee welke aanbieder en regio de gegevens verwerken. Het werk van gebruikers staat onversleuteld op het volume van deze service. Andere gebruikers zien het niet en het paneel toont het niet, maar wie de server of de back-ups beheert, kan erbij.

## Meer lezen

- [README in de hoofdmap](../../README.md): installeren, de beheeringangen en wat je regelt voor productie
- [Documentatie per onderwerp](../../docs/)
- [Website van GovChat-NL](https://govchat-nl.github.io/)
