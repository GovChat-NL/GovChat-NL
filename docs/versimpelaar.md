# Versimpelaar: duidelijke taal met behoud van betekenis

Versimpelaar is een eigen toepassing naast de chat. Open **Start → Versimpelaar**, kies de app in de app-launcher of open **/versimpelaar/** binnen je GovChat-omgeving. Je gebruikt je bestaande LibreChat-account. De app is geen chatgesprek en maakt geen LibreChat-conversatie aan.

## Aan de slag

1. **Kies B1 of B2.** B1 richt zich op korte zinnen en alledaagse woorden. B2 houdt meer ruimte voor nuance en uitgebreidere uitleg. Het gekozen niveau is een schrijfdoel, geen officieel taalcertificaat. B1 is niet voor iedere lezer eenvoudig genoeg.
2. **Plak tekst of upload één document.** PDF, DOCX, DOC, ODT, TXT en RTF worden ondersteund. Gebruik **Upload bestand** of sleep een bestand naar het uploadvak. De app toont de werkelijke serverlimieten voor bestandsgrootte en tekstlengte.
3. **Controleer de uitgelezen tekst.** Uploads gebruiken dezelfde beveiligde tekstextractie als GovChat-documentuploads. Opmaak, tabellen, scans, beschadigde of beveiligde documenten kunnen problemen geven. Je mag de uitgelezen tekst aanpassen: je bewerkte werktekst wordt verwerkt, niet een oudere uploadversie.
4. **Behoud belangrijke termen.** Open *Woorden die niet veranderen* (onder het taalniveau). Typ een woord en druk op Enter of **+ Toevoegen**, klik op een suggestie onder *Uit je tekst*, of plak een hele lijst via **Lijst plakken of bewerken**. Groene labels staan in je tekst; grijze komen er niet in voor. Maximaal 100 termen van 120 tekens. Termen die in de bron staan, moeten letterlijk en even vaak terugkomen. Termen die niet in de bron staan, worden niet ingevoegd. De beheerder kan een standaardlijst instellen; **Standaardlijst herstellen** herstelt die lijst. Je kunt iedere term verwijderen of de hele lijst leegmaken. Termen worden alleen voor deze werkruimte onthouden, niet in browseropslag.
5. **Kies Vereenvoudigen.** De tekst wordt in delen herschreven en gecontroleerd; standaard worden vier delen tegelijk verwerkt, of meer als de beheerder de modellimieten heeft ingesteld. Je ziet hoeveel delen succesvol zijn afgerond. De procentuele voortgang is géén tijdsvoorspelling. Een deel kan enkele minuten duren; de teller kan dus lang stil blijven staan. Je krijgt pas uitvoer als het hele document is afgerond.
6. **Vergelijk en beoordeel zelf.** Lees de oorspronkelijke en vereenvoudigde tekst naast elkaar (op mobiel onder elkaar). Controleer feiten, bedragen, datums, voorwaarden, termen en wetsverwijzingen. Lees de *Aandachtspunten* onder het resultaat en open *Wat heeft de AI aangepast?*. **Niet vereenvoudigd** betekent dat de tekst ongewijzigd is gebleven, niet dat een herschrijving succesvol is uitgevoerd.
7. **Kopieer het resultaat.** Kopiëren levert alleen platte tekst. HTML en modelopmaak worden nooit uitgevoerd. Als de browser kopiëren weigert, kun je de uitvoer selecteren en zelf kopiëren. De app heeft geen downloadknop.
8. **Werk verder in een andere app.** Met **Verder in…** neem je het resultaat mee naar de chat of de Vertaler. Zie [verder-in-apps.md](verder-in-apps.md).

## Bewust en verantwoord gebruiken

AI kan informatie weglaten, feiten toevoegen, de betekenis veranderen of een verkeerde juridische formulering kiezen. Automatische controles beperken risico's, maar gebruiken zelf ook AI en vormen geen bewijs van juistheid, volledigheid of een officieel B1-/B2-niveau. Laat belangrijke juridische communicatie door een deskundige beoordelen en test teksten waar mogelijk met echte lezers. Gebruik alleen informatie die je volgens het beleid van je organisatie mag verwerken.

Een vereenvoudigde term kan minder precies zijn dan het origineel. Behoud waar nodig de officiële term en voeg zelf een passende uitleg toe. Versimpelaar ondersteunt communicatie, niet automatische besluitvorming.

## Verwerking, annuleren en fouten

- **In de wachtrij / Wordt verwerkt:** geen gedeeltelijke uitvoer; de teller geeft alleen afgeronde én gecontroleerde tekstdelen aan.
- **Status niet bereikbaar:** de server kan nog bezig zijn. Kies **Status opnieuw ophalen**. De app start niet automatisch een tweede verwerking. Controleer bij een onzeker startantwoord eerst **Mijn teksten** en vernieuw de lijst.
- **Verwerking annuleren:** vraagt eerst bevestiging. De server voorkomt dat deze verwerking later een resultaat opslaat. Externe n8n-/modeluitvoering stopt niet gegarandeerd meteen.
- **Altijd een resultaat:** ieder tekstdeel krijgt tot drie pogingen. Een nieuwe poging krijgt de concrete fout van de vorige mee (bijvoorbeeld een veranderd getal of een twijfel van de controle).
- **Vereenvoudigd · controleer aandachtspunten:** de getallen, termen en wetsverwijzingen kloppen, maar de onafhankelijke AI-controle twijfelt over een of meer zinnen. Je krijgt de herschrijving met een gele melding boven het resultaat en per twijfel een aandachtspunt. Beheerders kunnen dit uitzetten met `VERSIMPELAAR_UNVERIFIED_POLICY=original`; dan blijft zo'n deel ongewijzigd.
- **Deels vereenvoudigd / Niet vereenvoudigd:** een of meer delen staan er nog in de oorspronkelijke vorm, bijvoorbeeld omdat het filter van de AI-aanbieder het deel tegenhield of omdat getallen niet gelijk bleven. De aandachtspunten noemen het deelnummer en de reden. Oorspronkelijke tekst wordt nooit als vereenvoudigd gelabeld.
- **Al duidelijk · niet aangepast:** de tekst was al passend; er is niets veranderd.
- **Vereenvoudigen is niet gelukt:** alleen als de vereenvoudigingsdienst voor geen enkel deel bereikbaar was. Probeer het later opnieuw.
- **Opnieuw proberen:** vraagt bevestiging en start een nieuwe verwerking. Het oude mislukte/geannuleerde item blijft in de serverlijst tot je het verwijdert of het verloopt.
- **Sessieverloop:** volg **Opnieuw inloggen**. Je keert via de chat terug naar de app. Niet-opgeslagen bewerkingen overleven herladen niet.
- **Uploadfout:** je bestaande werktekst blijft staan. Controleer formaat, grootte, leesbaarheid en documentbeveiliging. Bij een verbindingsfout kan de server een upload al hebben opgeslagen: vernieuw eerst **Mijn uploads**.
- **Tekstbestand niet als UTF-8 opgeslagen:** een tekstbestand uit een ouder programma gebruikt soms een andere tekencodering. Sla het opnieuw op als UTF-8 (in Kladblok: Opslaan als, Codering UTF-8) of plak de tekst.
- **App sluiten:** stopt browserpolling, niet een serververwerking. Open een lopende verwerking later opnieuw vanuit de serverlijst. Een waarschuwing bij verlaten beschermt niet-opgeslagen bewerkingen waar de browser dat ondersteunt.

## Mijn teksten en privacy

Afgeronde resultaten worden automatisch op de server opgeslagen voor je eigen account. Onder **Mijn teksten** kun je resultaten openen, hernoemen of na bevestiging verwijderen. Lopende, mislukte en geannuleerde verwerkingen staan apart. Openen of **Nieuwe tekst** vraagt bevestiging als de huidige werkruimte wordt vervangen. Bewerken van een afgerond resultaat maakt de oude uitvoer los van de nieuwe werktekst, zodat oude uitvoer niet als resultaat van je wijziging wordt gepresenteerd.

De huidige standaard is 30 dagen bewaren vanaf aanmaak en maximaal 50 verwerkingen. Bij nieuwe verwerkingen kunnen de oudste afgeronde items eerder verdwijnen. Hernoemen verlengt de termijn niet. Uploadtekst vervalt standaard na 24 uur. De app toont de geconfigureerde grenzen; de beheerder kan de bewaartermijn en limieten wijzigen.

Verwijder uploads en verwerkingen **apart**:

- Een upload bevat alleen de uitgelezen tekst; originele bestandsbytes worden niet bewaard.
- Een verwerking bewaart een eigen momentopname van de invoer en het resultaat. Een upload verwijderen wist bestaande verwerkingen niet.
- Een upload verwijderen wist je huidige werktekst in het geopende browservenster niet. Kies **Nieuwe tekst** om die werkruimte leeg te maken.
- Een verwerking verwijderen wist haar bron/resultaat van de actieve serveropslag en annuleert actieve verwerking. Hostback-ups, n8n-/modelaanbiederlogs kunnen andere bewaartermijnen hebben; dit moet de beheerder afzonderlijk regelen.

Documentinhoud, aangepaste termen, resultaten en geschiedenis worden niet in lokale browseropslag bewaard. Eén uitzondering: kiest de gebruiker **Verder in…**, dan staat het resultaat hooguit 2 minuten in `sessionStorage` van het eigen tabblad, tot de andere app het heeft opgehaald (zie [verder-in-apps.md](verder-in-apps.md)). Verder kunnen alleen drie voorkeuren worden opgeslagen: licht of donker, het standaard taalniveau en of de zijbalk is ingeklapt; de app volgt ook de bestaande LibreChat-themavoorkeur. Er is geen offline documentarchief. De werkruimte is tijdelijk; wat onder Mijn teksten staat, blijft beschikbaar na herladen zolang de bewaartermijn niet is verstreken.

## Instellingen voor beheerders

De Versimpelaar heeft geen eigen pagina in GovChat Admin. Je stelt hem in met omgevingsvariabelen in `.env`; daarna herstart je de dienst `admin-overlay` (en n8n als je het model of de controle wijzigt). Alleen de lijst met termen die niet vereenvoudigd mogen worden kan een gebruiker in de app zelf aanpassen. Alle waarden met hun standaard staan ook in [.env.example](../.env.example).

| Variabele | Wat het regelt | Standaard |
|---|---|---|
| `VERSIMPELAAR_ENABLED` | zet de app aan of uit | `true` |
| `VERSIMPELAAR_DEFAULT_PRESERVED_WORDS` | termen die standaard blijven staan, als JSON-lijst; `[]` zet de standaardlijst uit | lijst met bestuurlijke termen |
| `VERSIMPELAAR_MODEL` | modelnaam in LiteLLM | `govchat-versimpelaar` |
| `VERSIMPELAAR_UNVERIFIED_POLICY` | wat er gebeurt als de controle twijfelt: `review` levert het concept met aandachtspunten, `original` laat dat tekstdeel ongewijzigd | `review` |
| `VERSIMPELAAR_MAX_CHARS` | maximale lengte van een tekst in tekens (100 tot 100.000) | `100000` |
| `VERSIMPELAAR_MAX_UPLOAD_BYTES` | maximale grootte van een bestand (hoogstens 12 MB) | `10485760` (10 MB) |
| `VERSIMPELAAR_RETENTION_DAYS` | aantal dagen dat teksten bewaard blijven (1 tot 365) | `30` |
| `VERSIMPELAAR_HISTORY_LIMIT` | aantal teksten dat per gebruiker bewaard blijft (1 tot 100) | `50` |
| `VERSIMPELAAR_CONCURRENCY` | aantal documenten dat tegelijk verwerkt wordt (1 tot 8) | `2` |
| `VERSIMPELAAR_CHUNK_CHARS` | grootte van de delen waarin een tekst wordt opgeknipt (500 tot 4000) | `4000` |
| `VERSIMPELAAR_CHUNK_CONCURRENCY` | delen van één document die tegelijk naar het model gaan (1 tot 8) | `4` |
| `VERSIMPELAAR_MAX_PARALLEL` | bovengrens voor gelijktijdige delen als het model een limiet heeft (1 tot 64) | `16` |
| `VERSIMPELAAR_TPM`, `VERSIMPELAAR_RPM` | limiet in tokens en verzoeken per minuut; leeg betekent dat de limiet uit LiteLLM wordt gelezen | leeg |
| `VERSIMPELAAR_WEBHOOK_URL` | adres van de n8n-workflow | de n8n-dienst in de stack, pad `/webhook/versimpelaar` |
| `VERSIMPELAAR_WEBHOOK_TOKEN` | token voor die workflow; leeg betekent `N8N_WEBHOOK_TOKEN` | leeg |
| `VERSIMPELAAR_MCP_TOKEN` | eigen token voor de MCP-server; leeg zet de MCP-server uit. Zie [Versimpelaar als MCP-server](versimpelaar-mcp.md) | leeg |
| `VERSIMPELAAR_EXTRACTOR_URL` | adres van de dienst die tekst uit bestanden haalt | de uitleesdienst in de stack, pad `/text` |
| `VERSIMPELAAR_WEBHOOK_TIMEOUT_MS` | hoe lang op de workflow wordt gewacht, in milliseconden | `570000` |
| `VERSIMPELAAR_EXTRACTION_TIMEOUT_MS` | hoe lang op het uitlezen van een bestand wordt gewacht, in milliseconden | `280000` |

Bij een waarde buiten het genoemde bereik start de dienst niet en staat in het logboek `Invalid` met de naam van de variabele. Bestanden uploaden werkt alleen als de uitleesdienst draait (`docker-compose.tika-upload.yml`).

## Frontendintegratie voor beheerders en reviewers

- De pagina en modules staan in [de appmap](../overlay/src/apps/versimpelaar/). De nieuwe exacte paginaroutes **/versimpelaar** en **/versimpelaar/** staan in [de bestaande proxyconfiguratie](../nginx/librechat-overlay.conf). De bestaande read-only mount van de volledige overlaybronmap dekt alle nieuwe bestanden: geen bundler, dependency, extra Docker-mount of frontendbuild nodig.
- Browserverzoeken gaan uitsluitend via **/govchat-api/versimpelaar**, door de bestaande proxy naar **/api/versimpelaar**. De eerdere backend-uploadlocatie heeft de langere extractietime-out al ingesteld. Zie [het volledige backendcontract](versimpelaar-api.md).
- [De API-client](../overlay/src/apps/versimpelaar/api.js) gebruikt [gedeelde LibreChat-authenticatie](../overlay/src/shared/librechat-api.js), en stuurt bij elk verzoek het kortlevende toegangstoken van LibreChat mee. De server vraagt LibreChat of dat token nog geldig is, dus uitloggen of blokkeren werkt binnen een minuut. Bij een 401 haalt de client één keer een nieuw token op en probeert het opnieuw. Uploads zijn ruwe bestandsbytes met URI-gecodeerde bestandsnaam, geen multipart of base64 vanuit de browser. Er staat geen webhookgeheim in de nieuwe launcherentry.
- [De controller](../overlay/src/apps/versimpelaar/controller.js) houdt alleen geheugenstatus bij, pollt om de 1,5 seconde en stopt op terminale status, fout of paginaverlaten. Afzonderlijke generaties en abortsignalen blokkeren late polls na annuleren, openen/verwijderen of teardown. Mutaties worden bij verbindingsproblemen niet automatisch herhaald.
- [De primaire launcher](../overlay/defaults/apps.json), [admin-launcherconfiguratie](../services/admin-overlay/apps.json) en [admin-standaardconfiguratie](../services/admin-overlay/admin/defaults/apps.json) verwijzen naar de eigen pagina. De startpagina toont de app via haar bestaande configuratie. Ook oude gepubliceerde entries met het oude Versimpelaar-doel worden door [de huidige overlay](../overlay/src/overlay.js) en de legacy loaders naar de nieuwe pagina geleid. De oude frontend-webhookimplementaties zijn verwijderd.
- De frontend wijzigt geen backendroute, service, workflow, geheim, runnerconfiguratie of backendcontract. De al aanwezige backendwijzigingen zijn behouden. De backend biedt een configureerbare standaard-termenlijst via zijn geauthenticeerde configuratiecontract; de gebruiker kan deze lijst bewerken of leegmaken. Stuur geen private termen via publieke appconfiguratie.
- Neem bij uitrol de appbestanden en proxyroute mee volgens de normale beheerprocedure. De gewijzigde adminstandaardconfiguratie vraagt bij image-gebaseerde defaults een rebuild van het adminimage. Controleer private configuraties die de startlijst overschrijven. Bewaar deployment-specifieke acceptatierapporten en screenshots buiten de publieke repository.

### Validatie zonder live diensten

[Frontendunit- en integratietests](../tests/overlay/versimpelaar.test.js) gebruiken de Node-testrunner zonder extra dependencies. Samen met [de bestaande startpaginatests](../tests/overlay/start-page.test.js):

    node --test tests/overlay/versimpelaar.test.js tests/overlay/start-page.test.js

[De zelfstandige Playwright-smokeharness](../tests/overlay/versimpelaar-smoke.cjs) start een loopbackserver met synthetische API-antwoorden en synthetische documenten. Hij raakt geen live deployment, extractor of model aan:

    node tests/overlay/versimpelaar-smoke.cjs

Playwright en een Chromium-installatie moeten beschikbaar zijn. Optioneel verwijzen PLAYWRIGHT_MODULE en PLAYWRIGHT_CHROMIUM naar bestaande installaties. VERSIMPELAAR_SCREENSHOTS bepaalt de uitvoermap; standaard is dit een tijdelijke map buiten de repository. De harness controleert thema's, desktop/mobiel, B1/B2/termen, veilige tekst, kopiëren en afwezigheid van een downloadknop, geschiedenis, uploads inclusief drag/drop, statusfouten, annuleren/retry, browseropslag en teardown. Er worden screenshots en een rapport geschreven. Dit is geen volledige WCAG-audit, geen live modelkwaliteitstest en geen end-to-endextractietest; backend-/extractorvalidatie staat in [de API-documentatie](versimpelaar-api.md).

De volledige publieke regressiesuite draait met `python3 scripts/run_regressions.py` in een geschoonde snapshot zonder deployment-configuratie of echte integraties. Deze suite bevat ook de launchercontracten en publicatieveiligheidstests.

### Alleen expliciet gekozen integratietests

De optionele browserprobes `tests/overlay/versimpelaar-live-ui.cjs` en `tests/overlay/versimpelaar-live-launcher.cjs` staan buiten de standaard CI-suite. Zij vereisen `GOVCHAT_LIVE_TESTS=true`, een expliciete `LIVE_ORIGIN` zonder pad of URL-credentials, `SYNTHETIC_SESSION` (een privé JSON-bestand met `id` en `refreshToken` voor een wegwerpaccount) en `VERSIMPELAAR_SCREENSHOTS`. Sessie en uitvoermap moeten buiten de repository staan. Gebruik nooit een regulier gebruikersaccount: deze probes maken en verwijderen gegevens en de UI-probe ruimt alle uploads/verwerkingen van het testaccount op. Er zijn geen standaard live URL's en er wordt geen SSO omzeild.

`tests/versimpelaar/live-extraction.cjs` genereert alleen synthetische documenten en vereist dezelfde opt-in plus expliciete `VERSIMPELAAR_EXTRACTOR_URL` en `JWT_SECRET` voor een gekozen testextractor. Deze waarden komen uit een privé testomgeving, nooit uit publieke voorbeelden of logs. Optionele eigen synthetische DOCX-/DOC-fixtures worden via `SYNTHETIC_DOCX` en `SYNTHETIC_DOC` opgegeven; er worden geen vaste runtimebestanden gezocht. `tests/versimpelaar/synthetic-doc.py` maakt een bewust onvolledig Word 97-rejectievoorbeeld op het expliciet opgegeven uitvoerpad, geen bewijs van succesvolle DOC-extractie.
