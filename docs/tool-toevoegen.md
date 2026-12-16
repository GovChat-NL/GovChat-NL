# Een tool toevoegen: stap voor stap

Dit document is voor ontwikkelaars die de assistent een nieuwe utility-tool willen geven: een tool die via het beheerpaneel (de overlay-admin) een vaste, openbare bron bevraagt of iets berekent. Voorbeelden zijn nieuws, feestdagen, grafieken en procesdiagrammen. Het patroon staat beschreven in [orchestrator-utility-tools.md](orchestrator-utility-tools.md).

Een tool die een eigen n8n-workflow of een MCP-server nodig heeft, volgt [agents/CONTRIBUTING.md](../agents/CONTRIBUTING.md).

Een utility-tool raakt ongeveer dertig bestanden. De stappen hieronder staan in de volgorde waarin ze werken; sla er geen over. Kijk als voorbeeld naar de wijziging die de procesdiagrammen toevoegde (`git log --oneline -- services/admin-overlay/admin/lib/utility-diagram.js`).

In de voorbeelden heet de tool `voorbeeld`.

## Voor je begint

- Maak een branch vanaf `dev`.
- Draai eenmalig `npm ci` in `services/admin-overlay/admin`. De tests laden de afhankelijkheden van het beheerpaneel. Zet daarna `NODE_PATH` op die map: `export NODE_PATH=$PWD/services/admin-overlay/admin/node_modules`.
- `make lint` en `make check` hebben de Docker-CLI nodig, maar geen draaiende stack.

## 1. Het contract

Leg vast wat de tool aanneemt en teruggeeft voordat je code schrijft.

- De assistent stuurt één JSON-tekst (`request`) van hooguit 16 KiB.
- De tool antwoordt met `{ "ok": true, … }` of met `{ "ok": false, "error": { "code", "message" } }`.
- Een externe bron heeft een vast adres in de code. Neem nooit een adres uit de invoer over.
- Behandel alles wat de bron teruggeeft als gegevens, nooit als instructie. Geef alleen de velden door die de assistent nodig heeft.

## 2. De module in het beheerpaneel

Maak `services/admin-overlay/admin/lib/utility-voorbeeld.js`. Gebruik `ToolError` en de bronclient uit `utility-common.js`; die begrenzen tijd, grootte en doorverwijzingen.

Sluit de module daarna aan:

| Bestand | Wat je toevoegt |
|---|---|
| `lib/utility-tools.js` | De naam in `TOOLS` en de aanroep van je functie. |
| `lib/orchestrator-config.js` | De naam in `TOOL_NAMES`. |

Uit `TOOL_NAMES` volgt vanzelf de omgevingsvariabele `N8N_ORCHESTRATOR_ENABLE_VOORBEELD` (de naam in hoofdletters). **Ontbreekt de variabele, dan staat de tool aan.** Kies bewust: een tool die een externe dienst bevraagt, mag je standaard uit zetten.

## 3. De policy in n8n

Voeg in `scripts/n8n-orchestrator-tool-policy.js` de tool toe aan **zowel** `TOOL_KEYS` (`govchat_voorbeeld_tool: "voorbeeld"`) **als** `OPTIONAL_KEYS`.

Vergeet je `OPTIONAL_KEYS`, dan keurt n8n een eerder gepubliceerde policy af waarin jouw tool nog niet voorkomt. Alle utility-tools staan dan uit tot het beheerpaneel opnieuw publiceert.

## 4. De toolbeschrijving en de workflows

Voeg in `scripts/orchestrator-utility-workflow.js` een regel toe aan `definitions`, met `key`, `id` (bijvoorbeeld `ToolVoorbeeld`), `name` (`govchat_voorbeeld_tool`) en `description`. De beschrijving is prompt: zeg wanneer de assistent de tool moet kiezen, wanneer juist niet, en hoe de invoer eruitziet.

Genereer daarna de exports:

```sh
node scripts/update-utility-tools.js
make check
```

Dit script werkt alleen de koppelingen van de utility-tools in de orkestratorexport en de utility-subworkflows bij. Gebruik hiervoor niet `scripts/update-orchestrator-workflow.js`: dat schrijft ook alle andere onderdelen van de orkestrator opnieuw en kan een grote wijziging geven die niets met jouw tool te maken heeft. Bekijk altijd met `git diff --stat` of alleen `algemeen/orchestrator-litellm.json` en je nieuwe `govchat-utility-voorbeeld.json` zijn gewijzigd.

### Statusregel in de chat

Terwijl een tool werkt, ziet de gebruiker een regel boven het antwoord. Geef je tool daar een gewone zin in `scripts/librechat-tool-labels.js`: een lopende vorm en een voltooide vorm, bijvoorbeeld *Voorbeeld opzoeken* en *Voorbeeld opgezocht*. Voeg een regel toe aan `LABELS` en een geval aan `tests/librechat-tool-labels.test.js`. Zonder regel toont de chat *Hulpmiddel gebruiken*, nooit de technische naam.

## 5. De schakelaar in het beheerpaneel

Voeg in `services/admin-overlay/admin/views/orchestrator-editor.html` een selectievakje `tool-voorbeeld` toe en zet de naam in de twee lijsten met toolnamen verderop in dat bestand (laden en opslaan).

## 6. Configuratie

- `docker-compose.yml`: geef `N8N_ORCHESTRATOR_ENABLE_VOORBEELD` door aan `govchat-overlay-admin`.
- `.env.example`: de variabele met een korte uitleg en een veilige standaardwaarde.

Het beheerpaneel gaat voor de omgevingsvariabele; dat regelt de bestaande code.

## 7. De gebruikershandleiding

De handleiding toont een tool alleen als hij aan staat. Daarvoor zijn deze bestanden nodig:

| Bestand | Wat je toevoegt |
|---|---|
| `lib/manual-tools.js` | Een regel in de catalogus en de naam in de lijst met utility-tools. |
| `lib/manual-context.js` en `lib/manual-model.js` | De capability van je tool. |
| `views/help-editor-assets/editor.js` | Dezelfde capability met een label. |
| `docs/manual-content.json` | Een onderwerp voor gebruikers, in gewone taal. |

Werk daarna de afgeleide bestanden bij en controleer ze:

```sh
python3 scripts/manual-error-inventory.py --update
python3 scripts/build-manual-content.py
python3 scripts/build-manual-content.py --check
python3 scripts/manual-error-inventory.py
```

De inventaris houdt bij welke foutmeldingen in de code staan. Elke nieuwe of gewijzigde module in `lib/` verandert die inventaris, dus deze stap is ook nodig als je geen tekst in de handleiding wijzigt. Bekijk de wijziging in `docs/manual-error-inventory.json` voordat je haar commit: staat er een onderwerp in dat geen foutmelding is, dan heeft het script een regel in je code verkeerd gelezen.

## 8. Eval-cases

Voeg in `tests/orchestrator/llm-eval/cases.json` minstens één case toe waarin de tool gekozen moet worden en één waarin hij juist niet gekozen mag worden. Doe dit na stap 4: een case met een tool die nog niet in de export staat, geeft "onbekende tool".

```sh
make eval-static
```

`make eval-static` controleert of de cases geldig zijn. Het controleert niet of je een negatieve case hebt toegevoegd; let daar zelf op. Heb je een model beschikbaar, draai dan ook `make eval-orchestrator` (zie [de eval-uitleg](../tests/orchestrator/llm-eval/README.md)).

## 9. Tests

- Noem je test `tests/orchestrator/utility-voorbeeld.test.js`. De regressiesuite neemt dat patroon vanzelf mee. Bij een andere naam of map voeg je het patroon toe in `scripts/run_regressions.py`.
- Test zonder netwerk: leg antwoorden van de bron vast in `tests/fixtures/utility-tools/` en gebruik alleen openbare, niet-persoonlijke gegevens.
- Werk de bestaande tests bij die de lijst met tools vastleggen: `tests/orchestrator/utility-tools.test.js` en `tests/manual/tools-backend.test.js`.

```sh
make lint
make check
node --test tests/orchestrator/utility-*.test.js tests/manual/*.test.js
```

Een paar tests in `tests/orchestrator/` en `tests/manual/` hebben een n8n-image of Docker nodig en falen zonder. Draai dezelfde opdracht op `dev` om te zien welke tests al faalden en meld dat in de PR. De volledige suite (`python3 scripts/run_regressions.py`) ziet alleen bestanden die git kent: doe eerst `git add`.

## 10. Documentatie en PR

- Beschrijf de tool in een eigen document in `docs/`, voor beheerders: wat doet de tool, welke bron gebruikt hij, wat gaat er naar buiten, hoe zet je hem aan of uit.
- Link dat document vanuit `README.md` en vanuit [orchestrator-utility-tools.md](orchestrator-utility-tools.md).
- Vul het PR-sjabloon in. Noem bij Uitrol dat het image van het beheerpaneel opnieuw gebouwd moet worden en dat de workflows opnieuw geïmporteerd moeten worden.

## Controlelijst

- [ ] Module, `TOOLS` en `TOOL_NAMES`
- [ ] `TOOL_KEYS` én `OPTIONAL_KEYS`
- [ ] Definitie, `node scripts/update-utility-tools.js`, alleen gerelateerde exports gewijzigd
- [ ] Statusregel in `scripts/librechat-tool-labels.js`
- [ ] Schakelaar in het beheerpaneel (drie plekken in `orchestrator-editor.html`)
- [ ] `docker-compose.yml` en `.env.example`
- [ ] Handleiding, inventaris en beide controles
- [ ] Positieve en negatieve eval-case
- [ ] Eigen test, bijgewerkte lijsttests, `make lint` en `make check`
- [ ] Document in `docs/` en link in `README.md`
