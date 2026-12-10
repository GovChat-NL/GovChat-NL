# LLM-eval van de orkestrator

Snelle, goedkope controle of de orkestrator bij een vraag de **juiste tool kiest** (of juist géén tool), en optioneel of het antwoord aan een criterium voldoet. Er is geen draaiende stack voor nodig: het script bouwt uit de workflow-export precies na wat het orkestratormodel ziet:

- de systeemprompt, via dezelfde n8n-expressie als in `orchestrator-litellm.json`, met de gebundelde standaard-masterprompt;
- de invoer, platgeslagen tot `[user] ...`-regels zoals de workflow dat doet;
- alle tools die aan de externe (of interne) agent hangen, met hun echte beschrijving en `$fromAI`-parameters.

Dat stuurt het naar een OpenAI-compatibele endpoint met een klein model. Een klein model is hier een voordeel: als zelfs dat de juiste tool kiest, zijn prompt en toolbeschrijvingen duidelijk genoeg. Faalt het kleine model, dan is dat een signaal om een beschrijving aan te scherpen, niet per se een productiefout.

## Draaien

```sh
# Zonder model: valideert cases.json tegen de workflow (draait ook in CI)
node tests/orchestrator/llm-eval/run.js --static

# Met GitHub Models (gratis tier, sleutel = GitHub-token met models:read)
EVAL_API_KEY=$(gh auth token) node tests/orchestrator/llm-eval/run.js

# Tegen de lokale LiteLLM uit de stack
EVAL_BASE_URL=http://localhost:4000/v1 EVAL_API_KEY=$LITELLM_API_KEY EVAL_MODEL=gpt-5.4-mini \
  node tests/orchestrator/llm-eval/run.js --judge --repeat 3

# Eén of enkele cases
node tests/orchestrator/llm-eval/run.js --only b1-expliciet,tijd-nu
```

| Optie | Betekenis |
|---|---|
| `--static` | Geen netwerk; controleert cases en meldt tools zonder positieve case. |
| `--judge` | Laat een tweede modelaanroep het antwoord beoordelen tegen `rubric` (alleen bij cases zonder toolaanroep). |
| `--repeat N` | Draai iedere case N keer; een case slaagt alleen als alle runs slagen. Gebruik 3 om wisselvalligheid te zien. |
| `--min-score 0.9` | Exitcode 1 als minder dan dit deel van de cases slaagt. |
| `--only a,b` | Alleen deze case-id's. |
| `--include-disabled` | Ook tools meenemen die in de export uitgeschakeld zijn (zoals TOPdesk). |
| `--out rapport.json` | Volledig rapport als JSON. |

Omgeving: `EVAL_BASE_URL` (standaard `https://models.github.ai/inference`), `EVAL_API_KEY` (valt terug op `GITHUB_TOKEN`), `EVAL_MODEL` (standaard `openai/gpt-4.1-mini`), `EVAL_JUDGE_MODEL`, `EVAL_PROMPT_FILE` (eigen masterprompt), `EVAL_WORKFLOW_FILE`.

## Een case toevoegen

Voeg een object toe aan [`cases.json`](cases.json):

```json
{
  "id": "korte-kebab-case-naam",
  "beschrijving": "Wat deze case bewaakt, in één zin.",
  "messages": [{ "role": "user", "content": "De vraag van de gebruiker" }],
  "expect": { "tool": ["naam_van_tool"], "forbid": ["tool_die_niet_mag"] },
  "rubric": "Optioneel: waaraan het antwoord moet voldoen (alleen met --judge)."
}
```

- `expect.tool` is een lijst (één van deze tools moet aangeroepen worden) of `"none"` (geen tool, bijvoorbeeld eerst een vraag terugstellen).
- Voeg bij iedere nieuwe of gewijzigde tool minstens één positieve en één negatieve case toe. `--static` meldt tools zonder positieve case.
- Gebruik uitsluitend verzonnen voorbeelden. **Nooit** echte gesprekken, namen, e-mailadressen of interne documenten: de cases zijn publiek en gaan naar een externe provider.
- Een private organisatieprompt test je lokaal met `EVAL_PROMPT_FILE`; commit die prompt niet.

## In CI

[`orchestrator-llm-eval.yml`](../../../.github/workflows/orchestrator-llm-eval.yml) draait de statische controle bij iedere relevante PR, en de modelrun met GitHub Models (alleen `models: read`, geen extra secrets) handmatig, wekelijks en bij PR's die de orkestrator, de standaardprompt of de cases wijzigen. De modelrun is voorlopig **niet blokkerend**: hij schrijft de score in de samenvatting van de run. Zet hem op blokkerend zodra de score een paar weken stabiel is.

## Grenzen

- Er wordt alleen de **eerste** modelbeurt beoordeeld: welke tool het model kiest. Tools worden niet echt uitgevoerd.
- GitHub Models heeft lage limieten (aantal verzoeken per minuut en per dag). Houd de set compact en gebruik `--concurrency 1` als je 429-fouten ziet.
- Voor een end-to-end check met de echte stack en het productiemodel blijft `tests/orchestrator/run-validation.js` de aangewezen test.
