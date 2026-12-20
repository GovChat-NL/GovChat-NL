# Modelkeuze voor de orkestrator (Luna / Terra / Sol)

Gebruikers kiezen in de modelkiezer van LibreChat tussen **Luna**, **Terra** en **Sol**.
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
2. **Bridge** (`bridge/models.json`): `sol` → `http://n8n:5678/webhook/orchestrator?model=sol`.
   De bridge stuurt het modelveld zelf niet naar n8n; de query wel.
3. **n8n** (`Detect Image Messages`): vraagt `GET /api/internal/orchestrator/models?model=sol`
   (intern token) en krijgt alleen `{ slot, litellm_model }` terug. Het chatmodel-knooppunt gebruikt
   dat model, of bij een storing `N8N_ORCHESTRATOR_MODEL_*` uit de omgeving. Een onbekende keuze wordt de standaard.
4. **LiteLLM** routeert naar het echte model.
   Reageert dat model niet of zit het aan zijn limiet, dan gebruikt LiteLLM het
   [uitwijkmodel](uitwijkmodel.md) als je dat voor deze modelnaam hebt ingesteld (standaard niet).
   Stel het uitwijkmodel in voor elke LiteLLM-naam die je hier kiest, dus voor Luna, Terra en Sol apart.

Bestaande gesprekken met model `govchat-orchestrator` blijven werken en gebruiken de standaardkeuze.
`GOVCHAT_MINIMAL_UI=true` behoudt de modelkeuze (alleen orkestrator-specs).

## Bestanden

- `services/admin-overlay/admin/lib/orchestrator-models.js`: validatie, opslag, publicatie, resolutie.
- `services/admin-overlay/admin/lib/orchestrator-model-routes.js`: admin- en runtime-API.
- `services/admin-overlay/admin/lib/litellm-model-catalog.js`: controle van de modelnamen bij LiteLLM.
- `scripts/n8n-processEventStream.patched.js`: leesbare melding in de chat als het taalmodel faalt.
- `services/admin-overlay/admin/views/orchestrator-editor.html`: sectie Modelkeuze.
- `scripts/librechat-orchestrator-name.js`: LibreChat-overlay (naam + modelkeuze).
- `tests/orchestrator/model-store.test.js`, `tests/orchestrator-model-choice.test.js`.
