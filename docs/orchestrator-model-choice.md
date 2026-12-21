# Modelkeuze voor de orkestrator (Luna / Terra / Sol en Auto)

Gebruikers kiezen in de modelkiezer van LibreChat tussen **Luna**, **Terra** en **Sol**. Zet je
[Auto](#auto-per-vraag-het-passende-model) aan, dan kan GovChat per vraag het passende model kiezen.
Ze praten altijd met de assistent (de naam uit de chatweergavenaam, standaard "GovChat Orchestrator"); alleen het taalmodel achter
de orkestrator verschilt. LibreChat zelf is niet aangepast: alles loopt via configuratie en de
bestaande GovChat-overlays.

## Beheren

Er zijn drie lagen: **GovChat Admin → omgevingsvariabele → GovChat-standaard**. De voorrang geldt voor het
hele blok Modelkeuze, niet per instelling: zodra je in GovChat Admin de modelkeuze opslaat, gelden alle
waarden uit het beheerpaneel en worden de omgevingsvariabelen voor de modelkeuze niet meer gelezen, ook
de waarden die je niet hebt aangepast. Verwijder je de override, dan gelden de omgevingsvariabelen weer.

### 1. GovChat Admin → Assistent en modellen → Modelkeuze

| Instelling | Effect |
|---|---|
| Modelkiezer tonen in de chat | Uit: iedereen gebruikt de standaardkeuze; de kiezer toont alleen de assistent. |
| Standaardkeuze | Keuze voor nieuwe gesprekken en terugval voor onbekende of verborgen keuzes. Moet zichtbaar zijn. |
| Zichtbaar (per keuze) | Verborgen keuzes staan niet in de kiezer; verzoeken ernaar gebruiken de standaardkeuze. |
| Naam in kiezer / Omschrijving | Tekst in de kiezer (max. 40 / 200 tekens platte tekst). |
| LiteLLM-model | `model_name` in LiteLLM die de orkestrator voor deze keuze gebruikt. |

Opslaan werkt vanaf het volgende verzoek, zonder herstart (herlaad de chatpagina).
"Override verwijderen" zet alles terug naar de omgevingsvariabelen.

### 2. Omgevingsvariabelen (`.env`)

| Variabele | Standaard |
|---|---|
| `GOVCHAT_MODEL_CHOICE_ENABLED` | `true` |
| `GOVCHAT_MODEL_DEFAULT` | `luna` |
| `N8N_ORCHESTRATOR_MODEL_LUNA` | `gpt-5.4` |
| `N8N_ORCHESTRATOR_MODEL_TERRA` | `govchat-terra` |
| `N8N_ORCHESTRATOR_MODEL_SOL` | `govchat-sol` |
| `GOVCHAT_MODEL_<LUNA\|TERRA\|SOL>_LABEL` | `Luna` / `Terra` / `Sol` |
| `GOVCHAT_MODEL_<LUNA\|TERRA\|SOL>_DESCRIPTION` | korte omschrijving |
| `GOVCHAT_MODEL_<LUNA\|TERRA\|SOL>_VISIBLE` | `true` |

Bij een ongeldige waarde start GovChat Admin wel, maar meldt het blok Modelkeuze "Modelkeuze ongeldig of
onbereikbaar; herstel of reset vereist" en wordt er geen modelkeuze geleverd (fail closed). Wijzigingen vereisen
hercreatie van `govchat-overlay-admin`. `N8N_ORCHESTRATOR_MODEL_*` staat ook op n8n: dat is de
terugval als GovChat Admin onbereikbaar is.

### 3. `librechat.yaml` (eenmalig, per installatie)

- `modelSpecs.list`: de drie keuzes (`luna`, `terra`, `sol`) op endpoint `govchat-orchestrator`.
  De namen zijn vast; labels, omschrijvingen, zichtbaarheid en standaard komen uit GovChat Admin.
- `interface.modelSelect: false`: de kiezer toont alleen deze keuzes, geen technische endpoints,
  "My Agents" of Beleidskompas (apps lopen via de orkestrator). `true` haalt die terug.
- `models.fetch: false` op `govchat-orchestrator`: LibreChat haalt de modellijst niet bij de bridge
  op. Die kent ook app-routes zoals `govchat-beleidskompas`, en die horen niet in de kiezer.
- Zolang GovChat Admin de modelkeuze publiceert, dwingt GovChat dit af, ook als de gebruikte
  `librechat.yaml` (bijvoorbeeld een eigen bestand via `LIBRECHAT_CONFIG_PATH`) geen of niet alle
  keuzes bevat: ontbrekende keuzes worden aangevuld en `modelSelect` staat uit. Zonder GovChat
  Admin geldt `librechat.yaml` zoals hij is.
- Bewust **geen** `modelSpecs.enforce`: dat weigert elk verzoek zonder spec, zoals bestaande
  gesprekken, de Beleidskompas-app en de smoke-tests.

LiteLLM-modellen staan in `litellm/config.yaml` (of de LiteLLM-UI); de namen moeten overeenkomen
met wat je hierboven invult. Terra en Sol zijn de aliassen `govchat-terra` en `govchat-sol`. Welke
Azure-deployment erachter zit, staat niet in de repo maar in `.env`:

| Variabele | Waarde | Standaard |
|---|---|---|
| `LITELLM_MODEL_TERRA` | `azure/<deployment>` voor Terra | `azure/gpt-5.4` (Luna) |
| `LITELLM_MODEL_SOL` | `azure/<deployment>` voor Sol | `azure/gpt-5.4` (Luna) |

Zonder deze variabelen werken Terra en Sol dus wel, maar met het Luna-model.

## Auto: per vraag het passende model

De meeste gebruikers weten niet welk model bij hun vraag past. Met de keuze **Auto** in de
modelkiezer kiest GovChat per vraag: het lichtste model voor korte, eenvoudige vragen en een
zwaarder model voor schrijfwerk, lange teksten, bijlagen en analyses. Handmatig Luna, Terra of
Sol kiezen blijft altijd mogelijk. Auto staat standaard uit.

### Instellen

In **GovChat Admin → Assistent en modellen → Auto**, of met omgevingsvariabelen. Net als bij de
modelkeuze geldt de voorrang voor het hele blok: sla je Auto in het beheerpaneel op, dan gelden
alle waarden uit het paneel.

| Instelling in het beheerpaneel | Variabele | Standaard |
|---|---|---|
| Keuze Auto tonen in de modelkiezer | `GOVCHAT_MODEL_AUTO_ENABLED` | `false` |
| Auto is de standaardkeuze voor nieuwe gesprekken | `GOVCHAT_MODEL_AUTO_DEFAULT` | `false` |
| Modellen waaruit Auto mag kiezen | `GOVCHAT_MODEL_AUTO_MODELS` | `luna,terra,sol` |
| Naam in kiezer | `GOVCHAT_MODEL_AUTO_LABEL` | `Auto` |
| Omschrijving | `GOVCHAT_MODEL_AUTO_DESCRIPTION` | korte omschrijving |

![Het blok Auto in GovChat Admin, met de modellen waaruit Auto mag kiezen en hoe vaak Auto welk model koos](img/modelkeuze-auto.png)

Auto werkt alleen als de modelkiezer aan staat (`GOVCHAT_MODEL_CHOICE_ENABLED`). Auto kiest
alleen uit de modellen die je toestaat en die zichtbaar zijn in de kiezer. Sta je er twee toe,
bijvoorbeeld Luna en Sol, dan gaan lichte en middelzware vragen naar Luna en zware naar Sol.
Auto stapt nooit over naar een ander model dan Luna, Terra of Sol zoals jij ze hebt ingesteld,
dus ook niet ongemerkt naar een andere aanbieder of regio. Wil je dat een model bij een storing
uitwijkt, stel dan het [uitwijkmodel](uitwijkmodel.md) in; dat staat los van Auto.

### Hoe Auto kiest

Auto gebruikt vaste regels, geen taalmodel. De keuze kost daardoor geen tokens en nauwelijks
tijd, en je kunt nagaan waarom een vraag bij een model terechtkwam. De eerste regel die past,
bepaalt het niveau:

| Niveau | Wanneer |
|---|---|
| Zwaar | De gebruiker vraagt om een analyse, vergelijking, afweging, onderbouwing of juridische toets (woorden zoals *analyseer*, *vergelijk*, *voor- en nadelen*, *stap voor stap*, *risicoanalyse*); of één bericht is 6.000 tekens of langer; of er zijn twee of meer bijlagen; of het hele gesprek is langer dan 40.000 tekens. |
| Midden | De gebruiker vraagt om tekst te schrijven of te bewerken (woorden zoals *schrijf*, *samenvatting*, *brief*, *notitie*, *vertaal*, *tabel*); of de vraag is 600 tekens of langer; of er is een bijlage of afbeelding; of het gesprek telt acht of meer vragen. |
| Licht | Al het andere: korte vragen, opzoeken, een begroeting. |

Het niveau geldt voor het hele gesprek en gaat alleen omhoog. Na een analyse blijft het gesprek
dus bij het zware model, ook als de volgende vraag kort is. Zo wisselt het model niet heen en
weer en blijft het antwoord in dezelfde lijn. De grenzen staan in
`services/admin-overlay/admin/lib/auto-model.js` (`RULES`) en de signaalwoorden in
`auto-model-signals.js`.

### Privacy

n8n berekent de kenmerken van het gesprek (lengtes, aantallen en of een signaalwoord voorkomt)
en stuurt alleen die getallen naar GovChat Admin. De tekst van het gesprek gaat niet mee. GovChat
Admin bewaart per dag hoe vaak Auto welk model koos, zonder vragen en zonder gebruikers
(`private/orchestrator-auto-counts.json`, 400 dagen). Die aantallen staan onder het blok Auto in
het beheerpaneel.

Om onder een antwoord te kunnen tonen welk model Auto koos, stuurt n8n ook het gespreksnummer
van LibreChat mee. GovChat Admin onthoudt per gesprek alleen de laatste keuze, hooguit twaalf
uur en alleen in het geheugen: geen gebruiker, geen tekst, niets op schijf. Na een herstart van
het beheerpaneel is dat geheugen leeg.

### Wat de gebruiker ziet

In de modelkiezer staat Auto bovenaan, met de naam en omschrijving die je instelt. De kosten
per model komen van LiteLLM en vallen dus bij het model dat Auto koos. LibreChat bewaart bij het
gesprek de keuze *Auto*, niet het gekozen model; verwacht in overzichten die per keuze uit de
gesprekkendatabase tellen daarom een eigen regel voor Auto.

Onder een antwoord dat met Auto is gemaakt, staat welk model het gaf, bijvoorbeeld *Auto koos
Sol voor dit antwoord.* De naam is die uit de modelkiezer, nooit de modelnaam van LiteLLM.

![Een gesprek met onder het laatste antwoord de regel dat Auto het model Sol koos](img/modelkeuze-auto-chat.png)

De chat vraagt de keuze op zodra het antwoord klaar is (`/govchat-api/orchestrator/auto-choice`,
alleen voor ingelogde gebruikers) en onthoudt de regel daarna in de browser, zodat hij blijft
staan als je terugbladert. Open je het gesprek later in een andere browser, dan staat de regel
er niet meer bij eerdere antwoorden. Bij een antwoord met een vaste keuze (Luna, Terra of Sol)
komt er geen regel: het model staat dan al in de kiezer. Staat Auto uit, dan vraagt de chat
niets op.

### Controleren

`tests/orchestrator/model-auto-cases.json` bevat verzonnen vragen van verschillende zwaarte met
het niveau dat Auto moet kiezen; `node --test tests/orchestrator/model-auto.test.js` controleert
ze. Voeg een vraag toe als je merkt dat Auto verkeerd kiest, en pas daarna de regels aan.
Een vergelijking van kwaliteit en kosten met vast Luna en vast Sol vraagt echte modellen en
hoort bij `make eval-orchestrator` op een eigen omgeving.

### Controle op modelnamen

Een modelnaam die LiteLLM niet kent, laat elke chat met die keuze mislukken. GovChat controleert dat daarom op drie plekken:

- **Bij het starten** vraagt GovChat Admin de modellijst op bij LiteLLM (`/v1/models`). Ontbreekt een gekozen model, dan staat in de log van `govchat-overlay-admin` een regel die begint met `[models] LiteLLM kent deze gekozen modellen niet`. Die regel noemt de keuze, de modelnaam en de modellen die LiteLLM wel kent.
- **In GovChat Admin** toont het blok Modelkeuze of alle gekozen modellen bestaan. Het invulveld voor het LiteLLM-model stelt de bestaande namen voor. Opslaan met een onbekende naam wordt geweigerd. Is LiteLLM onbereikbaar, dan kun je wel opslaan en meldt het blok dat de namen niet gecontroleerd zijn.
- **In de chat** krijgt de gebruiker bij een fout van het taalmodel een korte melding in plaats van een leeg antwoord, bijvoorbeeld dat het ingestelde taalmodel niet bestaat. De melding noemt geen modelnamen of technische details. De uitvoering in n8n blijft als fout staan, zodat je de echte oorzaak in n8n en in de LiteLLM-log terugvindt.

GovChat Admin gebruikt hiervoor `LITELLM_URL` en `LITELLM_API_KEY`, die het al heeft. De modellijst wordt een minuut bewaard.

### Kiezer toont nog endpoints of Beleidskompas?

Dan draait LibreChat nog met een oude configuratie. LibreChat leest `librechat.yaml` alleen bij het
starten. Maak de container opnieuw aan:

```bash
docker compose up -d --force-recreate librechat
```

Controleer ook of `LIBRECHAT_CONFIG_PATH` in `.env` naar `./librechat.yaml` wijst, en of
`orchestrator-models.json` in de publicatiemap van GovChat Admin staat
(`${GOVCHAT_DATA_ROOT}/overlay/publish/`).

## Hoe de keuze doorloopt

1. **LibreChat**: de gebruiker kiest bijvoorbeeld Sol (spec `sol`, model `sol`).
   De naamoverlay (`scripts/librechat-orchestrator-name.js`) past labels, omschrijvingen,
   zichtbaarheid en standaard toe uit `orchestrator-models.json` (gepubliceerd door GovChat Admin,
   zonder LiteLLM-namen) en zet de assistentnaam als afzender (`preset.modelLabel`).
2. **Bridge** (`bridge/models.json`): `sol` → `http://n8n:5678/webhook/orchestrator?model=sol`; Auto is `?model=auto`.
   De bridge stuurt het modelveld zelf niet naar n8n; de query wel.
3. **n8n** (`Detect Image Messages`): vraagt `GET /api/internal/orchestrator/models?model=sol`
   (intern token) en krijgt alleen `{ slot, litellm_model }` terug. Het chatmodel-knooppunt gebruikt
   dat model, of bij een storing `N8N_ORCHESTRATOR_MODEL_*` uit de omgeving. Een onbekende keuze wordt de standaard.
   Bij `model=auto` stuurt n8n de kenmerken van het gesprek mee en kiest GovChat Admin het model. Staat Auto uit
   of is GovChat Admin onbereikbaar, dan geldt de standaardkeuze, respectievelijk het Luna-model uit de omgeving.
4. **LiteLLM** routeert naar het echte model.
   Reageert dat model niet of zit het aan zijn limiet, dan gebruikt LiteLLM het
   [uitwijkmodel](uitwijkmodel.md) als je dat voor deze modelnaam hebt ingesteld (standaard niet).
   Stel het uitwijkmodel in voor elke LiteLLM-naam die je hier kiest, dus voor Luna, Terra en Sol apart.

Bestaande gesprekken met model `govchat-orchestrator` blijven werken en gebruiken de standaardkeuze.
`GOVCHAT_MINIMAL_UI=true` behoudt de modelkeuze (alleen orkestrator-specs).

## Bestanden

- `services/admin-overlay/admin/lib/orchestrator-models.js`: validatie, opslag, publicatie, resolutie.
- `services/admin-overlay/admin/lib/orchestrator-model-routes.js`: admin- en runtime-API.
- `services/admin-overlay/admin/lib/auto-model.js` en `auto-model-signals.js`: instellingen, regels en tellingen van Auto.
- `overlay/src/shared/auto-model-note.js` en `auto-model-note-core.js`: de regel onder een antwoord met het model dat Auto koos.
- `scripts/orchestrator-auto-model-workflow.js`: zet het blok voor de modelkeuze, met de kenmerken voor Auto, in de orkestrator-workflow.
- `services/admin-overlay/admin/lib/litellm-model-catalog.js`: controle van de modelnamen bij LiteLLM.
- `scripts/n8n-processEventStream.patched.js`: leesbare melding in de chat als het taalmodel faalt.
- `services/admin-overlay/admin/views/orchestrator-editor.html`: sectie Modelkeuze.
- `scripts/librechat-orchestrator-name.js`: LibreChat-overlay (naam + modelkeuze).
- `tests/orchestrator/model-store.test.js`, `tests/orchestrator-model-choice.test.js`, `tests/orchestrator/model-auto.test.js`, `tests/overlay/auto-model-note.test.js` en de browsercontrole `tests/overlay/auto-model-note-browser.cjs`.
