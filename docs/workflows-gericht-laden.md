# Workflows gericht laden en bewust uitzetten

`make reload-workflows` laadt alle workflows uit `agents/n8n/workflows` opnieuw en publiceert elke workflow die in de repository actief is. Dat past niet altijd. Twee instellingen helpen daarbij.

## Een workflow bewust uit laten

Wil je een workflow op een server uit laten, bijvoorbeeld de afbeeldingsgenerator of het Beleidskompas, zet zijn id dan in `.env`:

```sh
N8N_DISABLED_WORKFLOWS='govchat-image-generator-litellm,govchat-beleidskompas-hoofdagent'
```

Gebruik komma's tussen de id's. Het id staat bovenaan in het workflowbestand (`"id"`).

Bij elke herlaad gebeurt dan het volgende:

- De workflow wordt wel geïmporteerd, zodat hij bij is als je hem later aanzet, maar niet gepubliceerd. Stond hij aan, dan zet de herlaad hem uit.
- De orchestrator krijgt geen tool die deze workflow aanroept. Zo biedt de assistent niets aan wat toch niet werkt.

De orchestrator zelf kun je zo niet uitzetten. Een ongeldig id stopt de bootstrap met een melding.

Zonder deze instelling zet een herlaad een workflow die je in n8n met de hand hebt uitgezet weer aan, als hij in de repository actief is.

## Alleen bepaalde workflows laden

Na een update hoeven vaak alleen de gewijzigde workflows opnieuw geladen te worden. Geef de paden mee, gezien vanaf `agents/n8n/workflows`:

```sh
make reload-workflows-gericht BESTANDEN="govchat-utility-time.json algemeen/versimpelaar-litellm.json"
```

De orchestrator gaat altijd mee, omdat hij naar de andere workflows verwijst. Welke workflowbestanden sinds de vorige versie zijn veranderd, zie je met:

```sh
git diff --name-only <vorige-versie> HEAD -- agents/n8n/workflows | sed 's|^agents/n8n/workflows/||'
```

Zonder Make zet je `AGENTS_IMPORT_FILES` bij het starten van `n8n-bootstrap`:

```sh
AGENTS_IMPORT_FILES="govchat-utility-time.json" docker compose … up -d --force-recreate n8n-bootstrap
docker compose … wait n8n-bootstrap
docker compose … restart n8n
```

Een onbekend pad stopt de bootstrap met een melding. Een gerichte herlaad wijzigt de markers van de bootstrap niet. Ook hier geldt `N8N_DISABLED_WORKFLOWS`.

## Instellen in het beheerpaneel

Deze twee instellingen staan alleen in `.env`, net als `AGENTS_BOOTSTRAP_FORCE`. Ze bepalen wat de bootstrap doet bij het laden van workflows. Het beheerpaneel laadt zelf geen workflows en kan een workflow in n8n niet aan- of uitzetten. Een schakelaar in het beheerpaneel zou pas bij de volgende herlaad effect hebben, en dat is verwarrend.

Voor het dagelijks aan- en uitzetten gebruik je de schakelaars die het beheerpaneel wel heeft. Die werken direct:

- **Apps** (GovChat Admin → Apps): verbergt een app in het app-menu.
- **Utility-tools** (GovChat Admin → Orchestrator): zet hulpmiddelen van de assistent aan of uit, zoals grafieken en procesdiagrammen.

`N8N_DISABLED_WORKFLOWS` is voor workflows die op een server structureel uit blijven, bijvoorbeeld omdat de dienst erachter daar niet draait.
