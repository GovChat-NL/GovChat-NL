# Tools combineren in één bericht

De assistent kan in één chatbericht meerdere tools na elkaar gebruiken. Het resultaat van de ene tool is dan de invoer van de volgende. Een gebruiker vraagt bijvoorbeeld om cijfers uit OpenBesluitvorming, een grafiek daarvan en een Word-document met de uitkomst. Dit document legt uit hoe dat werkt, wat een beheerder kan instellen en waar de grenzen liggen.

## Hoe het werkt

De orkestrator is een agent die in rondes werkt. In elke ronde kiest het model één of meer tools, of het geeft het eindantwoord. De resultaten van de tools gaan terug naar het model, dat daarmee de volgende ronde ingaat. Dit geldt voor de interne en de externe agent.

Twee dingen sturen dit gedrag:

- **De ketenregel in de systeemprompt.** Die staat onder het kopje `[TOOLS COMBINEREN]`. Ze begint met de toolkeuze: het model gebruikt alleen een tool als de vraag gegevens, een bestand of een handeling nodig heeft die het zonder die tool niet kan leveren. Schrijven, samenvatten, vertalen en uitleggen doet het zelf, ook als er een datum, bedrag of adres in de tekst staat. Daarna zegt de regel dat het model eerst bepaalt welke tools in welke volgorde nodig zijn, dat het de uitkomst van een tool als invoer voor de volgende gebruikt en dat het cijfers, namen en links exact overneemt. De regel zegt ook dat het model geen tools toevoegt waar niet om is gevraagd, en dat het na een mislukte stap niet verdergaat met verzonnen gegevens.
- **Het stappenmaximum.** Dit is het aantal rondes dat het model per bericht mag gebruiken. De laatste ronde is het antwoord zelf. Bij de standaard van 12 zijn er dus 11 toolrondes. Een ronde waarin het model meerdere tools tegelijk aanroept telt als één. De prompt noemt het aantal toolrondes, zodat het model op tijd afrondt.

Bestaande regels blijven voorgaan. Voor een grote zoekactie in OpenBesluitvorming vraagt de assistent nog steeds eerst toestemming, ook als die zoekactie een stap in een keten is.

## Instellen

| Waar | Instelling |
|---|---|
| `.env` | `N8N_ORCHESTRATOR_MAX_STEPS`, een geheel getal van 2 tot 30, standaard `12` |
| Beheerpaneel | GovChat Admin → Orchestrator → Tools combineren → Maximaal aantal stappen per bericht |

Het beheerpaneel wint van de omgevingsvariabele. Zodra een beheerder de Orchestrator-pagina opslaat, geldt de waarde uit het paneel. Een wijziging in het beheerpaneel werkt vanaf het volgende chatbericht; n8n hoeft niet opnieuw te starten.

Een ongeldige waarde in `.env` wordt niet stilzwijgend vervangen: de admin-overlay start dan niet en meldt de fout in het logboek, net als bij een ongeldige tijdzone. Is het beheerpaneel tijdelijk onbereikbaar, dan gebruikt de workflow de omgevingsvariabele en anders de standaard. Het gesprek loopt dan gewoon door.

De variabele staat op drie services in `docker-compose.yml`: `govchat-overlay-admin` (standaard voor het beheerpaneel) en `n8n` en `n8n-runners` (terugval in de workflow).

### Welke waarde kies je?

Reken per tool één ronde, en twee voor Word en PowerPoint (eerst de sjablonen opvragen, dan het bestand maken). Een keten van cijfers ophalen, grafiek en Word-document kost zo vier tot vijf rondes. Een bron waarin het model eerst moet zoeken en verkennen kost meer. De standaard van 12 laat ruimte voor één herstelpoging.

Een hogere waarde maakt langere ketens mogelijk, maar een bericht kan dan langer duren en meer tokens kosten. Elke ronde stuurt het hele gesprek en alle eerdere toolresultaten opnieuw naar het model.

Bereikt het model het maximum zonder eindantwoord, dan breekt n8n de beurt af met een foutmelding en krijgt de gebruiker geen antwoord. Zie je dat in de n8n-logboeken als `Max iterations reached`, verhoog dan het maximum of vraag gebruikers hun opdracht te splitsen.

## Grenzen

- **Gegevens lopen via het model.** Het model typt de cijfers uit het ene toolresultaat over in de invoer van de volgende tool. Bij lange tabellen is dat traag en kan er een cijfer verkeerd terechtkomen. De grafiektool accepteert daarom maximaal 60 categorieën en 8 reeksen. Gebruikers horen de uitkomst te controleren tegen het eerste toolresultaat; de handleiding wijst daarop.
- **Toolresultaten blijven niet bewaard tussen berichten.** Een vervolgvraag als ‘zet dat nu in een document’ werkt alleen met wat zichtbaar in het vorige antwoord stond.
- **Uitgeschakelde tools doen niet mee.** Een keten kan alleen tools gebruiken die voor die gebruiker zijn aangeboden.

## Aanpassen en testen

De ketenregel, het maximum en de laadcode in de workflow komen uit [`scripts/orchestrator-chain-workflow.js`](../scripts/orchestrator-chain-workflow.js). Pas de tekst daar aan en draai de generator opnieuw; wijzig de workflow-export niet met de hand.

```sh
node scripts/orchestrator-chain-workflow.js
node --test tests/orchestrator/utility-tool-chaining.test.js
make check
make eval-static
```

De LLM-eval kent ketencases. Zo'n case speelt de rondes na met vaste toolresultaten en controleert of het model de tools in de juiste volgorde gebruikt, niets toevoegt en stopt na een fout. Zie [de README van de eval](../tests/orchestrator/llm-eval/README.md). Voeg bij een nieuwe tool die in ketens bruikbaar moet zijn een ketencase toe.

## Uitrol en terugdraaien

Na de update importeer je de workflows opnieuw met `make reload-workflows` en herstart je de admin-overlay met `make rebuild-admin`. Workflow-id's en webhookpaden zijn niet gewijzigd.

Terugdraaien kan door de vorige versie van `orchestrator-litellm.json` te importeren. Een opgeslagen `max_steps` in de beheerconfiguratie is dan onschadelijk; de oude workflow leest het veld niet.
