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

# Met Azure OpenAI (v1-API, deploymentnaam als model)
EVAL_BASE_URL=https://<resource>.openai.azure.com/openai/v1 EVAL_API_KEY=... \
  EVAL_API_KEY_HEADER=api-key EVAL_MODEL=gpt-4.1-mini node tests/orchestrator/llm-eval/run.js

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

Omgeving: `EVAL_BASE_URL` en `EVAL_API_KEY` (verplicht), `EVAL_API_KEY_HEADER` (bijvoorbeeld `api-key` voor Azure; standaard `Authorization: Bearer`), `EVAL_MODEL` (standaard `gpt-4.1-mini`), `EVAL_JUDGE_MODEL`, `EVAL_PROMPT_FILE` (eigen masterprompt), `EVAL_WORKFLOW_FILE`.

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
- Een **ketencase** controleert een hele beurt met meerdere tools. Gebruik dan `expect.chain` in plaats van `expect.tool`, en geef in `tool_results` per tool het resultaat dat het model terugkrijgt:

  ```json
  {
    "id": "keten-voorbeeld",
    "beschrijving": "Cijfers ophalen en daarna in beeld brengen.",
    "messages": [{ "role": "user", "content": "Haal de aantallen per jaar op en maak er een staafdiagram van." }],
    "tool_results": {
      "openbesluitvorming_statistics_tool": "{\"ok\":true,\"groups\":[{\"key\":\"2024\",\"count\":12}]}",
      "govchat_chart_tool": "{\"ok\":true,\"markdown\":\"...\"}"
    },
    "expect": { "chain": ["openbesluitvorming_statistics_tool", "govchat_chart_tool"], "forbid": ["image_generation_tool"] }
  }
  ```

  De tools uit `chain` moeten in deze volgorde voorkomen, elk in een latere ronde dan de vorige; andere aanroepen ertussen mogen, tenzij ze in `forbid` staan. Een stap mag een lijst met alternatieven zijn. Een lijst in `tool_results` geeft per aanroep van die tool het volgende resultaat; het laatste herhaalt zich. Een tool zonder resultaat geeft een foutmelding terug. De case slaagt alleen als het model binnen het stappenmaximum (`expect.max_steps`, standaard 12) een eindantwoord geeft. Met `--judge` wordt dat eindantwoord tegen `rubric` beoordeeld.
- Voeg bij iedere nieuwe of gewijzigde tool minstens één positieve en één negatieve case toe. `--static` meldt tools zonder positieve case.
- Gebruik uitsluitend verzonnen voorbeelden. **Nooit** echte gesprekken, namen, e-mailadressen of interne documenten: de cases zijn publiek en gaan naar een externe provider.
- Een private organisatieprompt test je lokaal met `EVAL_PROMPT_FILE`; commit die prompt niet.

## In CI

[`orchestrator-llm-eval.yml`](../../../.github/workflows/orchestrator-llm-eval.yml) draait de statische controle bij iedere relevante PR, en de modelrun handmatig, wekelijks en bij PR's die de orkestrator, de standaardprompt of de cases wijzigen. Voor de modelrun zijn de secrets `EVAL_BASE_URL` en `EVAL_API_KEY` nodig, plus de variabelen `EVAL_MODEL` en eventueel `EVAL_API_KEY_HEADER`. Zonder secrets slaat de workflow de modelrun over. GitHub Models is sinds juli 2026 opgeheven en kan niet meer gebruikt worden. Gebruik een aparte, goedkope deployment met een eigen budgetlimiet, niet de productiesleutel. De modelrun is voorlopig **niet blokkerend**: hij schrijft de score in de samenvatting van de run. Zet hem op blokkerend zodra de score een paar weken stabiel is.

## Grenzen

- Er wordt alleen de **eerste** modelbeurt beoordeeld: welke tool het model kiest. Tools worden niet echt uitgevoerd.
- Iedere run kost per case één of twee modelaanroepen met een systeemprompt van ruim 10.000 tekens. Houd de set compact en gebruik `--concurrency 1` als je 429-fouten ziet.
- Voor een end-to-end check met de echte stack en het productiemodel blijft `tests/orchestrator/run-validation.js` de aangewezen test.
