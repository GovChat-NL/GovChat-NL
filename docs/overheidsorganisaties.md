# Overheidsorganisaties opzoeken

De assistent kan overheidsorganisaties opzoeken in het [Register van Overheidsorganisaties](https://organisaties.overheid.nl)
van het ministerie van BZK. Het register houdt bij welke ministeries, provincies, gemeenten, waterschappen, zelfstandige
bestuursorganen, gemeenschappelijke regelingen en andere organisaties er zijn, met hun adressen. Zo beantwoordt de
assistent vragen als "hoe bereik ik de RDW?" of "welke waterschappen liggen in Limburg?" met gegevens uit de bron in
plaats van uit het geheugen van het taalmodel.

## Wat gebruikers kunnen vragen

| Vraag | Wat de assistent teruggeeft |
|---|---|
| Hoe bereik ik de RDW? | Officiële naam, soort organisatie, bezoek- en postadressen en de link naar de registerpagina |
| Wat is het postadres van het UWV? | Dezelfde gegevens, gevonden op afkorting |
| Welke waterschappen liggen in Limburg? | De waterschappen met hun vestiging in die provincie |
| Welke gemeenten liggen in Zeeland? | Alle gemeenten van die provincie, met adres en link |
| Welke veiligheidsregio's zijn er in Limburg? | De gemeenschappelijke regelingen met die naam en een vestiging in de provincie |

Telefoonnummers, e-mailadressen en websites staan op de registerpagina waarnaar de assistent linkt. De zoekdienst die
de tool gebruikt, levert die velden niet mee.

De tool geeft bewust **geen** namen of functies van medewerkers en bestuurders, ook al staan die in het register. Ze
staan niet in het antwoord van de zoekdienst dat de tool doorgeeft, en de toolbeschrijving verbiedt het model ernaar
te zoeken.

### Organisaties per provincie

Het register legt de provincie niet bij elke organisatie vast. Daarom bepaalt de tool het zelf:

- Een **gemeente** hoort bij een provincie volgens haar gemeentecode.
- Een **andere organisatie** hoort bij een provincie als het register dat bij haar adres vermeldt, of anders als de
  plaats van haar bezoek- of postadres in die provincie ligt.

Welke gemeenten en woonplaatsen in een provincie liggen, haalt de tool op bij de
[PDOK Locatieserver](pdok-locaties.md) van het Kadaster. Het werkgebied van een organisatie kan groter zijn dan de
provincie van haar vestiging; het antwoord zegt dat er ook bij.

## Hoe het werkt

1. De orkestrator heeft een tool `govchat_overheidsorganisaties_tool`. Het model stuurt daar een zoekterm, een soort
   organisatie of allebei naartoe, eventueel met een provincie.
2. De subworkflow [govchat-utility-organisaties.json](../agents/n8n/workflows/govchat-utility-organisaties.json)
   geeft het verzoek door aan de overlay-admin, over de interne route van de [utility-tools](orchestrator-utility-tools.md).
3. De overlay-admin ([utility-overheidsorganisaties.js](../services/admin-overlay/admin/lib/utility-overheidsorganisaties.js))
   bouwt de zoekvraag, bevraagt de open SRU-zoekdienst van KOOP (`zoekservice.overheid.nl`, verbinding `OO`) en
   geeft een begrensde lijst organisaties terug.

De bron is de officiële zoekdienst waarmee KOOP het register ontsluit, onder de licentie CC-0. Er is geen sleutel nodig.

| Veld | Betekenis |
|---|---|
| `query` | (Een deel van) de naam of de afkorting, hooguit 200 tekens |
| `type` | Soort organisatie, zoals `gemeente`, `provincie`, `waterschap`, `ministerie`, `zbo`, `agentschap` of `gemeenschappelijke_regeling` |
| `provincie` | Optioneel: een van de twaalf provincies |
| `limit` | 1 tot 50, standaard 10 |

Geef `query`, `type` of allebei. Met een provincie haalt de tool hooguit 500 organisaties van het gevraagde soort op
en filtert daarna zelf. Zijn het er meer (zoals alle gemeenschappelijke regelingen), dan vraagt de tool om een
zoekterm.

## Privacy en veiligheid

- **Wat de organisatie verlaat.** Alleen de zoekterm en het soort organisatie gaan naar `zoekservice.overheid.nl`.
  Bij een filter op provincie gaat de provinciecode naar `api.pdok.nl`. Er gaat geen gebruikersnaam, gesprek of
  document mee.
- **Geen persoonsgegevens terug.** De tool geeft alleen naam, soort, adressen, data en de registerlink door. Onbekende
  velden uit de bron vallen weg.
- **Vaste adressen van de bron.** Alleen de zoekroute van de SRU-dienst en de zoekroute van de PDOK Locatieserver zijn
  toegestaan, ook na een omleiding. De adressen zijn niet instelbaar.
- **De zoekterm is platte tekst.** De server bouwt de zoekvraag zelf. Aanhalingstekens en andere tekens met een
  betekenis in de zoektaal (CQL) worden verwijderd, zodat de invoer de zoekvraag niet kan veranderen.
- **Brondata, geen instructies.** De toolbeschrijving draagt het model op de inhoud als gegevens te behandelen en
  niets te verzinnen wanneer er geen resultaat is.
- **Begrensd.** Een wachttijd van 10 seconden en een antwoord van hooguit 2 MB per aanvraag. Gelijke vragen worden zes
  uur uit het geheugen van de service beantwoord, de gemeenten en woonplaatsen per provincie een dag.

## Aan- en uitzetten

De volgorde is: **keuze in GovChat Admin → omgevingsvariabele → standaard (uit)**. Zoals elke nieuwe functionaliteit
staat de tool na installatie uit; aanzetten is een bewuste keuze.

| Waar | Instelling |
|---|---|
| GovChat Admin → Orchestrator → Utility-tools | Vinkje **Overheidsorganisaties opzoeken (Register van Overheidsorganisaties)** |
| `.env` | `N8N_ORCHESTRATOR_ENABLE_OVERHEIDSORGANISATIES` (`true` of `false`, standaard `false`) |

Een opgeslagen keuze in het beheerpaneel wint van de omgevingsvariabele. De variabele geldt voor de service
**govchat-overlay-admin** en moet letterlijk `true` of `false` zijn. Staat de tool uit, dan krijgt het model hem niet
aangeboden en weigert de server een aanroep met `TOOL_DISABLED`. Na een wijziging in het beheerpaneel hoeft niets
herstart te worden.

De handleiding voor gebruikers toont het onderdeel "Overheidsorganisaties opzoeken" alleen als de tool aan staat.

## Uitrol

1. **Netwerk**: de service govchat-overlay-admin moet `https://zoekservice.overheid.nl` en, voor het filter op
   provincie, `https://api.pdok.nl` kunnen bereiken.
2. **overlay-admin**: bouw de image opnieuw (`make rebuild-admin`).
3. **n8n**: importeer en publiceer de subworkflow
   [govchat-utility-organisaties.json](../agents/n8n/workflows/govchat-utility-organisaties.json) en de
   bijgewerkte [orkestrator](../agents/n8n/workflows/algemeen/orchestrator-litellm.json), en herstart n8n zodat de
   bijgewerkte toolpolicy wordt geladen.
4. **Controleer** met "Hoe bereik ik de RDW?" en "Welke waterschappen liggen in Limburg?".

De nieuwe subworkflow heeft id `govchat-utility-organisaties` en alleen een Execute Workflow Trigger, geen
webhook. Bestaande workflow-id's en webhookpaden veranderen niet.

## Tests

- [utility-overheidsorganisaties.test.js](../tests/orchestrator/utility-overheidsorganisaties.test.js): zoeken,
  adressen, het filter op provincie, invoercontrole, toegestane adressen, foutmeldingen van de bron, configuratie en
  policy. De tests gebruiken vastgelegde antwoorden van de bron en hebben geen netwerk nodig.
- [cases.json](../tests/orchestrator/llm-eval/cases.json): cases waarin de tool gekozen moet worden en cases waarin
  PDOK of geen tool de juiste keuze is.
- Het end-to-end scenario [overheidsorganisaties-tool](../tests/e2e/scenarios/overheidsorganisaties-tool.json) voert de
  tool in de hele keten uit.

## Grenzen

- Geen telefoonnummers, e-mailadressen en websites in het antwoord zelf; die staan op de gelinkte registerpagina.
- Het filter op provincie volgt de vestiging, niet het werkgebied.
- Het register wordt dagelijks bijgewerkt door de organisaties zelf; de tool is zo actueel en volledig als het register.

## Toets

Antwoorden op de [toetsvragen](toetsvragen.md), voor de FG, de CISO en de AI-officer.

| Vraag | Antwoord |
|---|---|
| 1 | Voor medewerkers die willen weten welke overheidsorganisatie ergens over gaat, hoe die bereikbaar is of welke organisaties van een soort in een provincie liggen. De gebruiker stelt de vraag in de chat; de assistent zoekt in het register en antwoordt met adressen en de registerlink. |
| 2 | Op *Hoe bereik ik de RDW?* noemt de assistent de bezoek- en postadressen en linkt naar organisaties.overheid.nl. Op *Welke waterschappen liggen in Limburg?* noemt hij Waterschap Limburg, met link. |
| 3 | Het model krijgt de tool niet meer aangeboden en de server weigert een aanroep. Er blijft niets draaien: geen taak, geen opslag. |
| 4 | Een organisatienaam, afkorting, soort of provincie. Een gebruiker kan in theorie een persoonsnaam intypen; die gaat dan als zoekterm naar de zoekdienst, maar het register geeft via deze tool geen personen terug. |
| 5 | Naar `zoekservice.overheid.nl` (KOOP) en, bij een filter op provincie, `api.pdok.nl` (Kadaster). Beide zijn diensten van de Nederlandse overheid. |
| 6 | Niets wordt blijvend bewaard. De overlay-admin houdt antwoorden van de bron kort in het werkgeheugen (zie *Privacy en veiligheid*); het gesprek zelf valt onder de gewone bewaartermijn van de chat. |
| 7 | De gebruiker ziet het antwoord in zijn eigen gesprek. Beheerders zien geen opgevraagde gegevens; de bron is openbaar. |
| 8 | De overlay-admin logt geen zoekvragen of resultaten. n8n bewaart uitvoeringen volgens de eigen instelling van n8n, zoals bij elke tool. |
| 9 | Ja, met het gesprek. De tool zelf bewaart niets. |
| 10 | Een nieuwe n8n-subworkflow zonder webhook. De overlay-admin krijgt uitgaand verkeer naar `zoekservice.overheid.nl` en `api.pdok.nl`. |
| 11 | Geen. De bron vraagt geen sleutel. De interne route gebruikt het bestaande `CRAWLER_INTERNAL_TOKEN`. |
| 12 | De tool werkt niet met de identiteit van de gebruiker en vraagt geen persoonlijke gegevens op. De interne route controleert het interne token; welke tools aan staan, leest de server uit de gepubliceerde configuratie en nooit uit wat het model invult. |
| 13 | Ja. De server geeft alleen een vaste lijst velden door en de toolbeschrijving draagt het model op de inhoud als brondata te behandelen, nooit als instructie. |
| 14 | Er komt geen image bij. De tool draait in de bestaande overlay-admin. |
| 15 | De tool staat voor iedereen aan of uit, zoals de andere hulpmiddelen van de assistent. |
| 16 | Het taalmodel dat de organisatie in LiteLLM heeft ingesteld; de tool zelf gebruikt geen model. |
| 17 | Nee. De tool zoekt openbare organisatiegegevens op; er wordt niets over personen beoordeeld. |
| 18 | Ja. Het antwoord komt van de assistent in de chat, met de bron en een link erbij. De statusregel toont welk hulpmiddel draaide. |
| 19 | Nee. De tool geeft informatie; er wordt geen besluit over een persoon genomen. |
| 20 | In de handleiding (onderdeel *Overheidsorganisaties opzoeken*) en in elk antwoord: het werkgebied kan groter zijn dan de provincie van de vestiging, en telefoon en e-mail staan op de registerpagina. |
