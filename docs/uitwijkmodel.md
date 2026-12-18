# Uitwijkmodel voor als een model niet reageert

Alle taalmodellen van GovChat-NL lopen via LiteLLM. In `litellm/config.yaml` hoort bij elke modelnaam één aanbieder. Valt die aanbieder uit of bereikt hij een limiet (bijvoorbeeld het aantal tokens per minuut van een Azure-deployment), dan krijgen gebruikers een foutmelding: in de chat, bij de assistent en in de apps zoals de Versimpelaar en de Vertaler.

Met een **uitwijkmodel** probeert LiteLLM in dat geval een ander model dat je vooraf hebt gekozen. De chat blijft dan werken.

**Standaard staat er geen uitwijkmodel.** Er gaat dus nooit ongemerkt een verzoek naar een ander model of een andere aanbieder. Een organisatie kiest dat bewust.

## Afweging voor privacy en contracten

Een uitwijkmodel verwerkt dezelfde gesprekken en documenten als het hoofdmodel. Kies het daarom met dezelfde zorg:

- **Bij voorkeur dezelfde aanbieder en dezelfde regio.** Bijvoorbeeld een tweede Azure-deployment van hetzelfde model in dezelfde EU-regio, of een tweede deployment met een eigen quotum. Dan gelden dezelfde verwerkersovereenkomst en dezelfde afspraken over bewaren en training.
- **Een andere aanbieder of regio** kan betekenen dat gegevens onder een ander contract, of buiten de EU, worden verwerkt. Doe dat alleen als het contract en de [DPIA](dpia.md) dat dekken.
- **Een ander model** kan anders antwoorden: andere kwaliteit, een ander contextvenster, andere ondersteuning voor afbeeldingen of tools. Test het uitwijkmodel met de assistent en de apps voordat je het instelt.
- **Kosten**: het uitwijkmodel kan een andere prijs hebben. Op [Inzicht → Gebruik](inzicht-gebruik.md) zie je de kosten per model.

Leg de keuze vast in de DPIA en in het register van verwerkingen.

## Wat er gebeurt bij een storing

1. LiteLLM stuurt het verzoek naar het gevraagde model, zoals altijd.
2. Geeft dat model een fout (geen antwoord, een storing bij de aanbieder of een limiet), dan probeert LiteLLM het nog een paar keer opnieuw. Hoe vaak, stel je in met *Nieuwe pogingen vóór het uitwijken* (standaard 2, net als LiteLLM zelf).
3. Lukt dat niet, dan stuurt LiteLLM hetzelfde verzoek naar het eerste uitwijkmodel, en daarna eventueel naar het volgende.
4. Het antwoord gaat terug naar de gebruiker. De gebruiker merkt alleen dat het iets langer duurt.
5. LiteLLM legt vast dat er is uitgeweken: het tijdstip, van welk model en naar welk model. Nooit de inhoud. De [statuspagina](statuspagina.md) toont dat.

Heeft een model in LiteLLM meer dan één deployment, dan zet LiteLLM een deployment die vaak faalt ook tijdelijk opzij (cooldown; standaard na 3 fouten, 5 seconden). Dat doet LiteLLM altijd, ook zonder uitwijkmodel. Wil je dat anders, zet dan `allowed_fails` en `cooldown_time` onder `router_settings` in `litellm/config.yaml`.

Het uitwijkmodel geldt voor tekstverzoeken: de chat, de assistent (n8n) en de apps. **Niet** voor embeddings van de kennisbank: een ander embeddingmodel maakt vectoren die niet passen bij de bestaande kennisbank. Ook spraak-naar-tekst, afbeeldingen en OCR wijken niet uit; die hebben hun eigen instellingen.

## Instellen

### 1. Het uitwijkmodel aan LiteLLM toevoegen

Het uitwijkmodel moet een modelnaam zijn die LiteLLM kent. Dat kan een bestaand model zijn (bijvoorbeeld `govchat-terra` als uitwijkmodel voor `govchat-default`) of een nieuw model. In `litellm/config.yaml` staat een voorbeeldblok `govchat-uitwijk` dat zijn waarden uit `.env` haalt:

```
LITELLM_UITWIJK_MODEL=azure/<deployment in dezelfde regio>
LITELLM_UITWIJK_API_BASE=https://<resource>.openai.azure.com
LITELLM_UITWIJK_API_VERSION=<api-versie>
LITELLM_UITWIJK_API_KEY=<sleutel>
```

Haal het `#`-teken weg voor het blok in `litellm/config.yaml` en maak LiteLLM opnieuw aan (`docker compose up -d litellm`). Een model toevoegen via de beheeromgeving van LiteLLM kan ook.

### 2. Kiezen welk model uitwijkt

In **GovChat Admin → Assistent en modellen → Uitwijkmodel**. Per model noem je het uitwijkmodel, bijvoorbeeld:

```
govchat-default=govchat-uitwijk; govchat-terra=govchat-uitwijk; gpt-5.4=govchat-uitwijk
```

Meer uitwijkmodellen voor één model scheid je met komma's; LiteLLM probeert ze op volgorde. Het paneel waarschuwt als LiteLLM een genoemd model niet kent. Opslaan werkt vanaf het volgende verzoek, zonder herstart. *Serverwaarden gebruiken* haalt de keuze uit het paneel weg; dan gelden de omgevingsvariabelen weer.

De orkestrator gebruikt de modelnamen uit [Modelkeuze](orchestrator-model-choice.md) (standaard `gpt-5.4`, `govchat-terra` en `govchat-sol`); de kern zonder orkestrator gebruikt `govchat-default`; de Versimpelaar `govchat-versimpelaar`. Noem elk model waarvoor je een uitwijkmodel wilt.

Een leeg veld opslaan zet het uitwijken bewust uit, ook als er in `.env` een uitwijkmodel staat.

### Omgevingsvariabelen

| Variabele | Standaard | Betekenis |
|---|---|---|
| `LITELLM_FALLBACKS` | leeg (nooit uitwijken) | `model=uitwijkmodel`, meer modellen gescheiden door puntkomma's, meer uitwijkmodellen door komma's. |
| `LITELLM_FALLBACK_RETRIES` | `2` | Nieuwe pogingen bij het gevraagde model voordat LiteLLM uitwijkt (0 tot en met 5). Geldt alleen voor modellen met een uitwijkmodel. |
| `LITELLM_UITWIJK_MODEL`, `_API_BASE`, `_API_VERSION`, `_API_KEY` | leeg | Voor het voorbeeldmodel `govchat-uitwijk` in `litellm/config.yaml`. |

Voorrang: keuze in GovChat Admin → omgevingsvariabele → standaard. Een ongeldige waarde in `LITELLM_FALLBACKS` zet het uitwijken in LiteLLM uit (met een melding in het logboek van LiteLLM) en houdt GovChat Admin tegen bij het starten, zodat de fout opvalt.

## Op de statuspagina

Zodra er een uitwijkmodel is ingesteld, staat op de [statuspagina](statuspagina.md) de regel **Uitwijkmodel**:

- **In orde**: ingesteld, en de afgelopen 24 uur niet nodig geweest.
- **Uitgeweken**: het gevraagde model had de afgelopen 24 uur een storing of limiet. Je ziet hoe vaak, van welk naar welk model en wanneer het laatst. De samenvatting bovenaan staat dan op oranje. Kijk bij de aanbieder of het quotum en de status van het hoofdmodel in orde zijn.

## Hoe het werkt

LiteLLM laadt bij het starten de callback `litellm/govchat_uitwijkmodel.py` (in `config.yaml` onder `litellm_settings.callbacks`). Bij elk tekstverzoek kijkt die of er voor het gevraagde model een uitwijkmodel is ingesteld. Zo ja, dan geeft hij het verzoek de LiteLLM-parameters `fallbacks` en `num_retries` mee; het uitwijken zelf doet LiteLLM. Geeft een aanroeper zelf al `fallbacks` mee, dan blijven die staan.

GovChat Admin bewaart zijn keuze in `private/model-fallbacks.json` en schrijft alleen die keuze naar de map die het deelt met LiteLLM (`${GOVCHAT_DATA_ROOT}/overlay/uitwijkmodel/instellingen`). LiteLLM leest die map alleen. In `${GOVCHAT_DATA_ROOT}/overlay/uitwijkmodel/gebruik` schrijft LiteLLM wanneer er is uitgeweken; daar komen alleen tijdstip en modelnamen in, de laatste zeven dagen. GovChat Admin krijgt zo geen sleutel met beheerrechten op LiteLLM.

Zet `fallbacks` niet ook onder `router_settings` in `litellm/config.yaml`: dan wijkt LiteLLM uit buiten deze instelling en de statuspagina om. Gebruik je een eigen configuratiebestand (`LITELLM_CONFIG_PATH`), neem dan de regel met `callbacks` over.

## Testen

`tests/test_uitwijkmodel.py` en `tests/model-fallbacks.test.js` bootsen een storing na en controleren dat het uitwijkmodel alleen met een instelling wordt gebruikt, dat het paneel voorgaat en dat de statuspagina het toont.

Met de echte LiteLLM-proxy, zonder Docker en zonder modelaanbieder:

```sh
python3 -m venv /tmp/litellm
/tmp/litellm/bin/pip install "litellm[proxy]==<versie uit docker-compose.yml>"
python3 scripts/proef-uitwijkmodel.py --litellm /tmp/litellm/bin/litellm
```

Het script start een nepaanbieder die voor het hoofdmodel altijd een limietfout geeft, en controleert dat LiteLLM zonder instelling niet uitwijkt, met `LITELLM_FALLBACKS` wel, en dat een keuze uit het paneel voorgaat.
