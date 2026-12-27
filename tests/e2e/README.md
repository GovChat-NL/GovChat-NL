# End-to-end tests

Deze tests spelen gesprekken af door de hele keten en controleren de uitkomst. Een bericht gaat net als in de webinterface naar LibreChat, door de bridge naar de orkestrator in n8n, via LiteLLM naar het model en terug. De tools die de orkestrator aanroept worden echt uitgevoerd.

De stack is een wegwerpstack: hij wordt voor de run gestart met willekeurige wachtwoorden en daarna met alle gegevens verwijderd. Er zijn geen eigen servers of vaste omgevingen nodig. Alle testgesprekken zijn verzonnen; gebruik nooit echte gesprekken, documenten of persoonsgegevens in een scenario.

## Twee manieren van draaien

| | Nepmodel | Echt model |
|---|---|---|
| Wanneer | Iedere PR naar `dev` of `main`, elke nacht, lokaal | Alleen als het is aangezet (zie [Echt model](#echt-model)) |
| Model | Een scriptbaar nepmodel in de stack (`model-stub/`) | Claude via de Anthropic API |
| Sleutel nodig | Nee | Ja, als environment-secret |
| Kosten | Geen | Per run begrensd door LiteLLM |
| Wat het bewijst | Dat de keten werkt: inloggen, streamen, de orkestrator, het aanbieden en uitvoeren van tools, het terugkomen van het resultaat | Daarnaast: dat een echt model de juiste tool kiest |

Met het nepmodel schrijft het scenario voor welke tool het "model" aanroept en wat het daarna antwoordt. Al het andere is echt. Zo vangt deze test fouten die een unittest niet ziet, zoals een workflow die niet importeert, een tool die niet wordt aangeboden of een antwoord dat onderweg verloren gaat, zonder dat het geld kost of van een model afhangt.

Het nepmodel kan niet beoordelen of een toolbeschrijving goed genoeg is om een echt model de juiste keuze te laten maken. Daarvoor zijn de [LLM-eval](../orchestrator/llm-eval/README.md) en de run met een echt model.

## Wat er per run gebeurt

In CI draait de keten drie keer naast elkaar: met de LibreChat-versie uit `docker-compose.yml`, met `docker-compose.librechat-v0.8.9.yml` (`E2E_LIBRECHAT=v0.8.9`) en met `docker-compose.librechat-v0.9.0-rc1.yml` (`E2E_LIBRECHAT=v0.9.0-rc1`). Vooraf krijgt de checkout de rechten die een server met `umask 077` krijgt (bestanden 600, mappen 700), waarna de migratie `20261216-leesrechten-repository` ze herstelt, net als bij [bijwerken](../../docs/bijwerken.md). De stack start ook de detectieservice van Anonimiseren en de werker `govchat-retention`. Daarna volgen zes stappen, elk met een eigen verslag:

| Stap | Commando | Wat het controleert |
|---|---|---|
| Rooktest | `run.js rook` | Elke container draait en is gezond (en is niet herstart), `n8n-bootstrap` eindigde met 0, elk bestand onder `overlay/src` en elke app-pagina (`/start/`, `/anonimiseren/` …) geeft via de proxy een 200, elke app-pagina is echt de app en niet de indexpagina van LibreChat (die ook 200 geeft als een locatie in de proxy ontbreekt), en de logboeken van LibreChat, de proxy, het beheerpaneel, `govchat-retention`, Anonimiseren en de bridge bevatten geen rechtenfout. Verslag: `rook.md`. |
| Scenario's | `run.js test` | De gesprekken hieronder. Verslag: `rapport.md`. |
| Browsertest | `run.js browser` | Met Playwright en Chromium: inloggen via het formulier, het startscherm na het inloggen, de overlay in de chat, de rondleiding vanuit het accountmenu, en de bestandskaart van een Word-document dat het nepmodel heeft laten maken (voorbeeld en download). Elk antwoord op de overlay, de app-pagina's en de bestanden moet zonder foutstatus zijn. Schermafbeeldingen staan in `browser/`. Verslag: `browser.md`. Alleen met het nepmodel. |
| Gebruikersronde | `run.js ronde` | Drie gesimuleerde gebruikers (laptop, groot scherm in donker met ingeklapte zijbalk, telefoon) loggen in, komen op het startscherm, volgen de hele rondleiding, stellen een vraag en openen elke app uit de appkiezer of van het startscherm. Op elke pagina: echt de app, geen foutmelding in beeld, geen foutstatus, niet net te hoog of te breed, en elke markering van de rondleiding op een zichtbaar onderdeel. Draait ook tegen de devserver; zie [Gebruikersronde](../../docs/gebruikersronde.md). Verslag: `gebruikersronde.md`; schermafbeeldingen in `gebruikersronde/`. Alleen met het nepmodel. |
| Toegankelijkheid | `run.js toegankelijkheid` | Met axe-core, het toetsenbord en een smal scherm: het startscherm, de GovChat-onderdelen van de chat, elke app (ook met de hulp geopend) en elk scherm van het beheerpaneel, in licht, donker en op een telefoon. Zie [Toegankelijkheid](../../docs/toegankelijkheid.md). Verslag: `toegankelijkheid.md` en `toegankelijkheid.json`; schermafbeeldingen in `toegankelijkheid/`. Alleen met het nepmodel. |
| AVG-verzoek | `run.js avg` | Een nieuwe testgebruiker voert een gesprek en gebruikt de rondleiding. Daarna zoekt de beheerder de gebruiker op in het beheerpaneel, maakt een export (die het bericht, het leesbare gesprek en de rondleiding bevat, zonder wachtwoord of sessiegeheim) en verwijdert alles. De test controleert dat de controle achteraf *volledig* meldt, dat de gebruiker niet meer te vinden is, dat er niets in de chat en de apps over is, dat inloggen niet meer lukt en dat het wijzigingslogboek beide stappen noemt zonder het e-mailadres. Zie [AVG-verzoeken](../../docs/avg-verzoeken.md). Verslag: `avg.md`. Alleen met het nepmodel. |

Voor de browsertest, de gebruikersronde en de toegankelijkheidstoets zijn Playwright en axe-core nodig: `npm ci --prefix tests/e2e` en `npx --prefix tests/e2e playwright install chromium`.

## Lokaal draaien

Je hebt Docker met Compose en Node 22 nodig. Er mag geen andere GovChat-stack op dezelfde machine draaien: de teststack gebruikt dezelfde containernamen en poorten en weigert dan te starten.

```sh
make e2e        # stack starten, scenario's draaien, stack verwijderen
```

Of in losse stappen, handig als je een scenario schrijft:

```sh
node tests/e2e/run.js up      # eenmalig starten (ongeveer tien minuten)
node tests/e2e/run.js test    # zo vaak als je wilt
node tests/e2e/run.js down    # stack en gegevens verwijderen
```

Mislukt de import van de workflows (`n8n-bootstrap`), dan zet de runner de laatste tachtig regels van dat logboek gefilterd in de joblog, behalve bij een run met een echt model.

### Alleen de kern

```sh
node tests/e2e/run.js kern    # kern starten, vraag stellen, controleren, verwijderen
```

Dit start de stack zoals een beheerder de [kern](../../docs/kern-en-profielen.md) instelt: zonder profiel en met `librechat.kern.yaml`. De test stelt een vraag en controleert dat het antwoord rechtstreeks via LiteLLM van het model komt, niet via n8n. Daarna controleert hij dat er voor n8n, de bridge, Tika, Qdrant, de statistiekdienst, de beheerpanelen en Anonimiseren geen container bestaat, en dat de kernonderdelen draaien zonder te herstarten. Het verslag staat in `kern.md`. In CI is dit de job *Kern zonder n8n en bridge*.

### De demo

```sh
node tests/e2e/demo.js    # make demo, inloggen, vraag stellen, herstarten, wissen
```

Dit doet wat een bezoeker van de [demo](../../docs/demo.md) doet: `scripts/demo.sh start` zonder `.env` en zonder sleutels, inloggen met het demo-account en een vraag stellen. De test controleert dat het antwoord van het nepmodel komt, dat alleen de kern en het nepmodel draaien, dat alle poorten alleen op `127.0.0.1` luisteren en dat de demo binnen tien minuten klaar is. Met Playwright geïnstalleerd logt hij ook via het formulier in op een laptop- en een telefoonscherm, opent het gesprek en controleert dat de melding *niet voor productie* zichtbaar is; schermafbeeldingen staan in `<DEMO_MAP>-rapport/schermafbeeldingen`. Daarna stopt hij de demo, start hem opnieuw, stelt een vervolgvraag in hetzelfde gesprek en wist alles. Het wachtwoord uit de uitvoer van het script gaat door het geheimenfilter. `DEMO_MAP` bepaalt de werkmap; het verslag staat in `<DEMO_MAP>-rapport/demo.md`. In CI is dit de job *Demo zonder sleutels*.

Het rapport staat daarna in de werkmap (standaard `~/.cache/govchat-e2e/rapport`; op een GitHub-runner in de tijdelijke map van de runner): `rapport.md` en `rapport.json`, en bij een mislukte run met het nepmodel ook de gefilterde logboeken van de containers.

| Variabele | Standaard | Betekenis |
|---|---|---|
| `E2E_WORK_DIR` | `~/.cache/govchat-e2e` | Werkmap voor het envbestand, de gegevens en het rapport. Moet buiten de repository liggen en wordt alleen voor de eigenaar leesbaar gemaakt. |
| `E2E_OUTPUT_DIR` | `rapport` in de werkmap | Waar het rapport komt. |
| `E2E_SCENARIOS` | alle | Kommalijst van scenario-id's om alleen die te draaien. |
| `E2E_RUN_BUDGET_USD` | `1.5` | Maximale modelkosten van één run in dollars. LiteLLM weigert verzoeken boven dit bedrag. |
| `E2E_KEEP_STACK` | `false` | Met `true` laat `run.js all` de stack staan. |
| `E2E_STUB_PORT` | `18080` | Lokale poort van het nepmodel. |
| `E2E_STACK` | `volledig` | `kern` start alleen de kern; `run.js kern` zet dit zelf. |
| `E2E_LIBRECHAT` | `standaard` | `v0.8.9` of `v0.9.0-rc1` start LibreChat met de overlay van die versie. |
| `E2E_ANTHROPIC_API_KEY`, `E2E_MODEL` | leeg | Alleen voor de run met een echt model; zie hieronder. |

Dit zijn instellingen van de testrun, niet van GovChat zelf. Ze staan daarom niet in `.env.example` en niet in het admin-paneel. De omgeving van de teststack wordt per run gegenereerd door `make-env.js`.

## Een scenario toevoegen

Een scenario is een JSON-bestand in `scenarios/`. Voorbeeld:

```json
{
  "id": "tijd-tool",
  "beschrijving": "De tijdtool wordt echt uitgevoerd en het resultaat komt terug bij het model.",
  "turns": [
    {
      "user": "Hoe laat is het nu in Nederland?",
      "stub": {
        "steps": [
          { "tools": [{ "name": "govchat_time_tool", "arguments": { "request": "{\"action\":\"now\"}" } }] },
          { "text": "De tijdtool gaf een actuele tijd terug." }
        ]
      },
      "expect": {
        "tools": ["govchat_time_tool"],
        "forbid": ["govchat_chart_tool"],
        "stub": { "tool_result_pattern": "20\\d\\d-\\d\\d-\\d\\dT\\d\\d:\\d\\d" },
        "model": { "answer_pattern": "\\d{1,2}[:.]\\d{2}" }
      }
    }
  ]
}
```

- `turns`: de beurten van het gesprek, in volgorde. Een tweede beurt gaat verder in hetzelfde gesprek.
- `user`: wat de gebruiker typt.
- `stub.steps`: wat het nepmodel doet. Een stap met `tools` roept die tools aan met de gegeven argumenten; de laatste stap is de tekst van het antwoord. In die tekst haalt `{{tool.veld}}` een veld uit het laatste toolresultaat, zoals een echt model een grafiekblok overneemt.
- `expect.tools`: de tools die aangeroepen moeten zijn. Met het nepmodel exact deze lijst, met een echt model minstens deze.
- `expect.forbid`: tools die niet aangeroepen mogen zijn.
- `expect.answer_contains`: teksten die in het antwoord moeten staan.
- `expect.stub`: controles die alleen met het nepmodel kunnen. `tool_result_pattern` is een patroon waaraan het resultaat van elke tool moet voldoen (het bewijs dat de tool echt heeft gedraaid), `tools_offered` de tools die de orkestrator aan het model moet aanbieden, `history_contains` tekst uit een eerdere beurt die het model moet meekrijgen, `system_prompt` of er een systeemprompt is meegegeven.
- `expect.model`: controles die alleen met een echt model gelden, nu alleen `answer_pattern`.

Met het nepmodel moet de scripttekst bovendien ongewijzigd bij de gebruiker aankomen. Voeg bij een nieuwe of gewijzigde orkestratortool een scenario toe dat de tool aanroept en het resultaat controleert.

## Echt model

De job *Keten met echt model* in [`e2e.yml`](../../.github/workflows/e2e.yml) staat uit totdat een beheerder de repositoryvariabele `E2E_MODEL_ENABLED` op `true` zet. De job draait in een beschermde GitHub-environment:

| Environment | Gebruikt voor | Bescherming |
|---|---|---|
| `e2e-nightly` | Nachtelijke en handmatige runs | Alleen vanaf de branch `dev` |
| `e2e-pr` | Runs op een PR | Start pas na goedkeuring door de aangewezen reviewer |

In beide environments staan de secrets `E2E_ANTHROPIC_API_KEY` en `E2E_MODEL`. Ontbreekt er een, dan wordt de modelrun overgeslagen en blijft de workflow groen. Een PR vanuit een fork krijgt nooit secrets en slaat deze job over.

De run met een echt model test of een model de keten goed gebruikt, niet het gedrag van het productiemodel. Draait productie op een ander model, dan kan de toolkeuze daar anders uitvallen.

## Geheimhouding

- De modelsleutel staat alleen in de omgeving van één workflowstap. De testrunner geeft hem via de procesomgeving aan LiteLLM door en schrijft hem niet naar schijf. Alleen LiteLLM in de stack krijgt de sleutel; LibreChat, de bridge en n8n gebruiken een wegwerpsleutel die LiteLLM zelf uitgeeft, met een budget.
- De wachtwoorden van de stack zijn willekeurig per run en staan in een envbestand buiten de repository, alleen leesbaar voor de eigenaar. `make-env.js` weigert een pad binnen de repository.
- Alle uitvoer van Docker en het rapport gaan door een filter dat elke bekende geheime waarde vervangt, ook base64- en URL-gecodeerd. Daarna volgt een eindcontrole op alle bestanden die als artefact naar buiten gaan: staat er toch een geheime waarde in, dan wordt het bestand overschreven en mislukt de run.
- Bij een run met een echt model gaan er geen containerlogboeken naar buiten, alleen het gefilterde rapport.
- Er staan geen endpoints, deploymentnamen of sleutels in de repository. LiteLLM in de teststack logt geen berichtinhoud.

De unittests in `e2e-unit.test.js` bevatten een lektest met een verzonnen sleutel die deze maatregelen controleert.

## Bestanden

| Bestand | Doel |
|---|---|
| `run.js` | Start de stack, draait de scenario's, schrijft het rapport |
| `demo.js` | Ketentest voor `make demo` (zie [De demo](#de-demo)) |
| `make-env.js` | Maakt het wegwerp-envbestand met willekeurige geheimen |
| `docker-compose.e2e.yml` | Voegt het nepmodel toe en wijst LiteLLM naar de testconfiguratie |
| `litellm.e2e.yaml` | LiteLLM-configuratie met één model, `e2e-orchestrator` |
| `model-stub/server.js` | Het nepmodel (OpenAI-koppelingen *responses* en *chat completions*) |
| `lib/` | LibreChat-client, beoordeling, geheimenfilter, stackbeheer, rooktest (`rook.js`), browsertest (`browser.js`), gebruikersronde (`gebruikersronde.js`) en AVG-test (`avg.js`) |
| `package.json` | Vastgezette versie van Playwright voor de browsertest |
| `scenarios/` | De testgesprekken |
| `e2e-unit.test.js` | Unittests en lektest; draaien zonder Docker |
| `gebruikersronde-browser.test.js` | Test van de metingen van de gebruikersronde op verzonnen pagina's; zonder Docker, met Playwright |

## Bekende beperkingen

- **Lege 400 direct na een gestreamd antwoord.** Een verzoek dat via de proxy binnenkomt vlak nadat een antwoord klaar is met streamen, kreeg soms een lege `400` terug, omdat de proxy de verbinding van de stream hergebruikte. De testclient herhaalt zo'n niet-verwerkt verzoek, zodat de tests niet van die volgorde afhangen.
- **Openbare bronnen.** Een paar scenario's halen echte gegevens op bij een openbare bron, zoals CBS StatLine. Is zo'n bron even niet bereikbaar (het hulpmiddel meldt dan `SOURCE_UNAVAILABLE` of `UPSTREAM_TIMEOUT`), dan probeert de run dat scenario nog twee keer, met een halve minuut ertussen (`E2E_BRON_WACHTTIJD_MS`). Het rapport noemt het aantal pogingen. Blijft de bron weg, of is er een andere fout, dan mislukt het scenario gewoon.
- **Het testaccount** wordt aangemaakt door de bestaande container `librechat-seed-admin`. De tests wachten tot die klaar is en controleren het account daarna door in te loggen; de exitcode van de container telt niet mee.
- **Nog niet in de browser.** Bijlagen uploaden en de getekende grafiek worden nog niet in de browser getest; de scenario's controleren het grafiekblok in het antwoord. Inloggen via OpenID (Entra) test de [gebruikersronde](../../docs/gebruikersronde.md) op de devserver, niet op de wegwerpstack.
- **Geen beoordeling door een model.** Met een echt model controleert de test nu de toolkeuze en een patroon in het antwoord. Een inhoudelijke beoordeling volgt later.
