# Een app aansluiten op GovChat

Dit document is voor ontwikkelaars die een app met een eigen scherm naast de chat bouwen, zoals de Versimpelaar, de Vertaler of Transcriptie. Het somt alles op wat zo'n app raakt: de backend, het scherm, de koppeling met de orkestrator via n8n en later via MCP, de appkiezer, de handleiding, de rondleiding, het beheerpaneel, de configuratie, de tests en de documentatie.

Werk de lijst van boven naar beneden af en sla geen onderdeel over. Past een onderdeel niet bij je app, zet dat dan met een reden in de PR-beschrijving.

Bouw je geen app maar een tool voor de assistent? Volg dan [Een tool toevoegen](../tool-toevoegen.md) voor een utility-tool via het beheerpaneel, of [agents/CONTRIBUTING.md](../../agents/CONTRIBUTING.md) voor een eigen n8n-workflow.

In de voorbeelden heet de app `voorbeeld`. De Versimpelaar en de Vertaler zijn de beste voorbeelden om naast je werk te leggen.

## Ontwerpregels

1. **Eerst het contract.** Leg vast welke acties de app heeft, wat erin gaat en wat eruit komt, voordat je code schrijft. Het scherm, de chat-tool en later de MCP-server gebruiken allemaal hetzelfde contract. Zo geeft de app in de chat hetzelfde antwoord als in het eigen scherm.
2. **MCP is de standaard voor koppelingen.** Beschrijf elke actie als een MCP-tool: een naam, een Nederlandse uitleg wanneer je hem gebruikt, een invoerschema en een gestructureerd antwoord. Ook als de app nu nog via n8n met de orkestrator praat, schrijf je het contract al in deze vorm. Zie [Straks: via MCP](#straks-via-mcp).
3. **De logica staat één keer in de app-backend.** Kopieer geen kernlogica naar een n8n-workflow of naar het scherm. Een workflow of scherm roept de backend aan.
4. **De gebruiker komt uit het token, nooit uit de invoer.** Het scherm stuurt de LibreChat-sessie mee. De chat-tool gebruikt het gebruikers-id dat de bridge meestuurt, gecontroleerd met een eigen token. Een id dat het taalmodel invult, vertrouw je nooit.
5. **Instellingen in plaats van vaste waarden.** Model, limieten, bewaartermijn, adressen en teksten die per organisatie verschillen komen uit omgevingsvariabelen en het beheerpaneel. Het beheerpaneel gaat voor.
6. **Een app weet niet dat hij in GovChat draait.** Houd GovChat-specifieke dingen (inloggen, de knop naar de chat, de huisstijl) in de gedeelde onderdelen. Dan kan de app later ook los draaien of voor andere organisaties open.
7. **Gewone taal en toegankelijk.** Alle teksten in B1-Nederlands. Het scherm voldoet aan WCAG 2.2 AA: werkt met het toetsenbord, heeft labels voor schermlezers en genoeg contrast, in licht en donker thema.
8. **Lang werk geeft direct een link.** Duurt een actie langer dan een paar seconden, start dan een taak en geef een link terug waarmee de gebruiker het resultaat in de app opent.

## 1. Backend in het beheerpaneel

De backend draait in `services/admin-overlay/admin`. Volg de indeling van de Versimpelaar en de Vertaler.

| Bestand | Wat erin staat |
|---|---|
| `lib/voorbeeld-core.js` | De kern zonder opslag of HTTP: de acties uit het contract, de controles op de uitvoer, de foutcodes. Goed te testen. |
| `lib/voorbeeld-service.js` | Opslag per gebruiker, bewaartermijn, wachtrij, gelijktijdigheid en tempo richting LiteLLM (tpm/rpm, `Retry-After`). |
| `lib/voorbeeld-settings.js` | Instellingen uit het beheerpaneel met de omgevingsvariabelen als terugval. |
| `lib/voorbeeld-routes.js` | De routes onder `/api/voorbeeld` voor het scherm (met `requireUser`), de beheerroutes en, als de chat resultaten opslaat, een interne route met een eigen token. |
| `server.js` | De service aanmaken en de routes registreren, naast die van de andere apps. |

Regels voor de backend:

- Elke fout heeft een vaste code (`TOO_LONG`, `MODEL_UNAVAILABLE`) en een HTTP-status. Het scherm vertaalt de code naar een Nederlandse tekst.
- Begrens invoer: aantal tekens, uploadgrootte, aantal gelijktijdige taken per gebruiker.
- Sla werk alleen op voor de ingelogde gebruiker en ruim het op na de bewaartermijn. Zie [retention-policy.md](../retention-policy.md).
- Gebruik een eigen LiteLLM-alias voor het model (`govchat-voorbeeld` in `litellm/config.yaml`), zodat beheerders het model en de limieten per app kunnen kiezen.
- Behandel geüploade documenten en modeluitvoer als gegevens, nooit als instructies.
- Interne routes (alleen voor n8n of andere diensten) zet je in nginx dicht voor de buitenwereld (`return 404`).

## 2. Het scherm

Het scherm staat in `overlay/src/apps/voorbeeld/`.

| Bestand | Wat erin staat |
|---|---|
| `index.html` | `<html lang="nl">`, de kopregel met `data-govchat-launcher-mount="voorbeeld"`, hulp, thema en account, de zijbalk met geschiedenis, de hulp- en instellingenvensters, en een link om opnieuw in te loggen met `redirect_to` terug naar de app. |
| `page.js` | De schermlogica. Hergebruik `shared/` (thema, kopknoppen, hulp, LibreChat-sessie) en waar het past de controller van de Versimpelaar. |
| `api.js` | Alle aanroepen naar `/govchat-api/voorbeeld`, met de Nederlandse foutteksten per code en per HTTP-status. |
| `voorbeeld.css` | Alleen wat afwijkt van de gedeelde stijl. |

Aansluiten:

- Laad `overlay.js` met `?minimal=1&mount=voorbeeld` en zet `voorbeeld` in de lijst van eigen app-pagina's in `overlay/src/overlay.js` (`dedicatedLauncher`). Daarmee verschijnen de appkiezer en de [mededelingen](../mededelingen.md) ook in jouw app.
- Zet de app in de lijst van pagina's in `overlay/src/launcher.js`.
- Voeg in `nginx/librechat-overlay.conf` `location = /voorbeeld/`, de doorverwijzing van `/voorbeeld` en, bij uploads, `location = /govchat-api/voorbeeld/uploads` toe.
- Geef elke `<script>` en `<link>` een versieparameter (`?v=JJJJMMDD-n`) en verhoog die bij elke wijziging, zodat browsers geen oude bestanden gebruiken.
- Ondersteun een deep link `/voorbeeld/#open=<id>`, zodat de chat en andere apps een resultaat direct kunnen openen.
- Werk op een smal scherm: de zijbalk wordt dan een uitschuifpaneel.

### Toegankelijkheid

Het scherm voldoet aan WCAG 2.1 AA. De [toegankelijkheidstoets](../toegankelijkheid.md) in CI controleert elke app automatisch. Een eenheidstest faalt zolang je app daar niet in staat.

- Zet de app in `USER_PAGES` in `tests/e2e/lib/toegankelijkheid.js`: het pad, een selector die zichtbaar is als het scherm klaar is (`ready`), en de hulpknop (`help`).
- Precies één `h1`, en geen kopniveaus overslaan.
- Elk veld heeft een zichtbaar label met `for` en `id`. Een knop met alleen een icoon heeft een `aria-label`. Geef een knop of link met zichtbare tekst geen `aria-label` die daarvan afwijkt (WCAG 2.5.3).
- Alles werkt met het toetsenbord en elk element heeft een zichtbare focus. Zet nooit `outline: none` zonder andere markering.
- Een vak dat je verbergt op een smal scherm, verberg je alleen visueel als het de naam van een knop of link is (zoals `.brand-name` in `versimpelaar.css`), niet met `display: none`.
- Op 320 pixels breed scrolt de pagina niet horizontaal. Een brede tabel staat in een scrollgebied met `tabindex="0"`, `role="region"` en een `aria-label`.
- Meldingen die vanzelf verschijnen (klaar, fout) staan in een element met `role="status"` of `aria-live`.
- Een venster is een `<dialog>` of heeft `role="dialog"`, `aria-modal`, een naam, en sluit met Escape.
- Controleer licht en donker thema en een smal scherm, en draai lokaal `node tests/e2e/run.js toegankelijkheid`.

## 3. Koppeling met de orkestrator

De orkestrator is het enige startpunt in de chat. Een app wordt daar een tool.

### Nu: via n8n

| Onderdeel | Wat je doet |
|---|---|
| Generator | `scripts/voorbeeld-workflow.js` rendert de workflow. Pas de JSON nooit met de hand aan. |
| Workflow | `agents/n8n/workflows/algemeen/voorbeeld-litellm.json`, met een vaste workflow-`id`. Volg [agents/CONTRIBUTING.md](../../agents/CONTRIBUTING.md). |
| Orkestrator | Koppel de tool in `scripts/update-orchestrator-workflow.js` en draai het script opnieuw. Controleer met `git diff --stat` dat alleen jouw tool verandert. |
| Toolbeschrijving | Zeg wanneer de assistent de tool kiest, wanneer niet, en dat hij eindigt met de link naar de app. De beschrijving is prompt: behandel haar als code. |
| Gebruiker | Lees het gebruikers-id van de bridge uit de webhook van de orkestrator en controleer het token. Zet het id niet in het invoerschema voor het model. |
| Token | Gebruik een eigen token voor deze koppeling, niet een gedeeld token. |
| Resultaat in de app | Laat de workflow het resultaat via de interne route opslaan en geef `open_url` terug (`/voorbeeld/#open=<id>`). |
| Verwijzing | Laat de orkestrator naar de app verwijzen als een vraag beter in de app past, bijvoorbeeld bij lange documenten. |
| Evaluatie | Voeg in `tests/orchestrator/llm-eval/cases.json` minstens één case toe waarin de tool gekozen moet worden en één waarin juist niet. Draai `make eval-static`. |

Een app die niet in de chat hoort, sla je hier over. Zet de reden in de PR.

### Straks: via MCP

Het doel is dat elke app zijn contract ook als MCP-server aanbiedt (streamable HTTP, inloggen met OAuth via Entra ID). Dan kunnen LibreChat Agents, andere chats en andere organisaties de app gebruiken, en kan de orkestrator overstappen van de n8n-tool naar MCP zodra n8n per aanroep een gebruiker kan meesturen. Tot die tijd houd je de n8n-koppeling en schrijf je het contract al zo dat de MCP-server er later zonder herschrijven bij kan.

De Versimpelaar is het eerste voorbeeld: zie [Versimpelaar als MCP-server](../versimpelaar-mcp.md), met het contract in `versimpelaar-contract.js` en het protocol in `versimpelaar-mcp.js`. Hergebruik die bestanden voor een nieuwe app. Een MCP-server registreer je in de [MCP-registry](../../agents/mcp-hub/README.md). Externe MCP-servers komen GovChat binnen via de MCP-hub.

## 4. Appkiezer en startscherm

- Zet de app in beide standaardlijsten: `overlay/defaults/apps.json` en `services/admin-overlay/admin/defaults/apps.json`. Geef `id`, `name`, `icon`, een korte `description` in gewone taal, `url: "/voorbeeld/"` en `target: "navigate"`.
- Zet de app in `landing.apps` als hij op het welkomstscherm hoort.
- Het startscherm en de appkiezer lezen deze lijst; beheerders passen hem aan in GovChat Admin → Apps.

## 5. Toegang, Verder in… en de rondleiding

Deze onderdelen zijn gedeelde functies. Sluit je app erop aan zodra ze in `dev` staan.

- **Toegang per groep of gebruiker.** Laad de toegangscontrole in `index.html`, zodat een beheerder de app per groep kan aan- of uitzetten.
- **Verder in…** Laat de gebruiker zijn resultaat meenemen naar de chat of naar een andere app, en neem tekst aan die uit de chat of een andere app binnenkomt. Gebruik de gedeelde overdracht, niet een eigen variant.
- **Rondleiding.** Geef je app een eigen korte rondleiding: een blok in `APP_TOURS` in `overlay/src/shared/tour-content.js` en `startAppTour("<id>")` in je `page.js`, met wat de app doet en waar de gebruiker zelf op moet letten. Zie [Een rondleiding voor een app](../rondleiding.md#een-rondleiding-voor-een-app-voor-ontwikkelaars). Staat je app op het startscherm, dan kan de gebruiker daar kiezen of hij deze rondleiding wil.

## 6. Handleiding en hulp

- **Hulp in de app.** Het hulpvenster legt in gewone taal uit wat de app doet, wat hij niet doet en hoe de gebruiker het resultaat controleert.
- **Handleiding.** Voeg een onderdeel `apps-voorbeeld` toe aan [manual-content.json](../manual-content.json).
- **Hulp in de chat.** Voeg de app toe aan `lib/manual-tools.js` (met `appId: "voorbeeld"` en `passageId: "apps-voorbeeld"`) en aan de koppeling app naar onderwerp in `lib/manual-context.js`. Zet de app in de lijst met onderdelen van de hulpeditor (`views/help-editor-assets/editor.js`).
- **Foutcatalogus.** Nieuwe foutcodes en meldingen moeten in de foutinventaris. Beoordeel ze, draai `python3 scripts/manual-error-inventory.py --update` en daarna `python3 scripts/build-manual-content.py`. Zie [manual-development.md](../manual-development.md). Ververs de inventaris niet alleen om CI groen te krijgen.

## 7. Beheerpaneel en configuratie

| Onderdeel | Wat je doet |
|---|---|
| Instellingenscherm | `views/voorbeeld-editor.html`, met bij elke instelling de bron (paneel, omgevingsvariabele of standaard) en een knop om terug te zetten. |
| Navigatie | De pagina in `lib/admin-navigation.js` en een link en kaart in `views/dashboard.html`. |
| Statuspagina | Een bereikbaarheidscontrole voor de app en het model, zodra de statuspagina in `dev` staat. |
| Omgevingsvariabelen | `VOORBEELD_*` in `docker-compose.yml` bij de admin-service (en bij n8n als de workflow ze leest). Lege waarde betekent de ingebouwde standaard. |
| `.env.example` | Elke variabele met een lege of veilige standaard en een voorbeeld in commentaar. |
| LiteLLM | Een alias in `litellm/config.yaml`, met een voorbeeld van tpm en rpm in commentaar. |
| Beheerdocumentatie | De variabelen in de tabel van [services/admin-overlay/README.md](../../services/admin-overlay/README.md). |

## 8. Tests en CI

| Test | Waar |
|---|---|
| Kern, service, routes en server | `tests/voorbeeld/*.test.js` |
| Contract | Per actie een voorbeeld van invoer en het verwachte antwoord, ook foutgevallen. Deze tests worden straks ook de tests van de MCP-server. |
| Scherm zonder browser | `tests/overlay/voorbeeld.test.js` |
| Toegankelijkheid | De app in `USER_PAGES` in `tests/e2e/lib/toegankelijkheid.js`; zie [Toegankelijkheid](#toegankelijkheid). |
| Scherm in de browser | `tests/overlay/voorbeeld-smoke.cjs` met Playwright en een nepserver (`tests/voorbeeld/ux-demo-server.cjs`): laden, zijbalk, smal scherm, foutmeldingen, deep link, toetsenbord. |
| Aansluiting | [app-registration.test.cjs](../../tests/overlay/app-registration.test.cjs) controleert dat de app in de appkiezer, `overlay.js`, nginx, de standaardlijsten, de handleiding en de documentatie staat. |
| Workflow | `make check` en de tests in `tests/agents/` die de workflow raken. |
| Orkestrator | `make eval-static`, en bij een inhoudelijke wijziging `make eval-orchestrator`. |
| Alles | Zet nieuwe testgroepen in `scripts/run_regressions.py`, zodat CI ze draait. Voor een brede wijziging: `python3 scripts/run_regressions.py`. |

Verzin alle testteksten zelf. Gebruik nooit echte documenten, gesprekken of persoonsgegevens.

## 9. Documentatie

- `docs/voorbeeld.md`: wat de app doet, voor wie, hoe lang gegevens bewaard blijven, de instellingen en hoe de koppeling met de chat werkt.
- `docs/voorbeeld-api.md` als de app een API heeft die anderen gebruiken: de acties, de velden en de foutcodes. Dit is de leesbare vorm van het contract.
- Een regel over de app in de lijst met apps in [README.md](../../README.md), met een link naar `docs/voorbeeld.md`, en een schermafbeelding als de andere apps die ook hebben.
- De container en zijn rol in [services.md](../services.md) als de app iets aan de containers verandert.
- Zet in de PR schermafbeeldingen van het scherm, in licht en donker thema en op een smal scherm.
- **De website.** Elke nieuwe app of functie komt ook op de website [govchat-nl.github.io](https://govchat-nl.github.io/), die een eigen repository heeft: een korte uitleg in gewone taal, een schermafbeelding en waar nodig een handleiding. Werk de website bij in dezelfde week als de merge naar `dev`, en zet de link naar die wijziging in je PR. Kun je de website niet zelf bijwerken, zet dan in de PR wat erop moet komen.

## Volgorde

1. Contract en kern, met tests.
2. Service, routes en instellingen.
3. Scherm, nginx, appkiezer en standaardlijsten.
4. Handleiding, hulp en foutcatalogus.
5. Beheerpaneel en configuratie.
6. Koppeling met de orkestrator, met eval-cases.
7. Toegang, Verder in… en de rondleiding.
8. Documentatie, de website en de volledige regressie.

Het kan in één PR, maar een PR per stap of twee is makkelijker te beoordelen. Zet in elke PR welke onderdelen van deze lijst nog openstaan.
