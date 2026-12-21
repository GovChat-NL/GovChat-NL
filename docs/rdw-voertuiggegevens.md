# Voertuiggegevens opzoeken bij de RDW

Bij handhaving, wagenparkbeheer en vergunningen, zoals een ontheffing voor een milieuzone, willen medewerkers weten wat
voor voertuig bij een kenteken hoort. De RDW publiceert die gegevens als [open data](https://opendata.rdw.nl), zonder
gegevens over eigenaren of houders. De assistent kan ze bij een kenteken opzoeken.

## Wat gebruikers kunnen vragen

| Vraag | Wat de assistent teruggeeft |
|---|---|
| Welke emissieklasse heeft kenteken QQ-555-Q? | Per brandstof de emissieklasse (Euronorm), het uitlaatemissieniveau en de CO2-uitstoot |
| Wat voor voertuig is QQ-555-Q? | Voertuigsoort, merk, handelsbenaming, inrichting, Europese voertuigcategorie, kleur en massa |
| Wanneer verloopt de APK van QQ-555-Q? | Vervaldatum APK, datum eerste toelating en of het voertuig WAM-verzekerd is |

(QQ-555-Q is een verzonnen voorbeeld; de letter Q komt niet voor op Nederlandse kentekens.)

De tool geeft bewust **geen** eigenaar, houder of adres: die gegevens zijn niet openbaar en staan niet in deze bron. Ook
de datum van de laatste tenaamstelling geeft de tool niet door. Of een voertuig een milieuzone in mag, bepalen de regels
van de gemeente; de assistent geeft de gegevens en verwijst voor het besluit naar die regels.

## Hoe het werkt

1. De orkestrator heeft een tool `govchat_rdw_tool`. Het model stuurt daar alleen een kenteken naartoe.
2. De subworkflow [govchat-utility-rdw.json](../agents/n8n/workflows/govchat-utility-rdw.json) geeft het verzoek door
   aan de overlay-admin, over de interne route van de [utility-tools](orchestrator-utility-tools.md).
3. De overlay-admin ([utility-rdw.js](../services/admin-overlay/admin/lib/utility-rdw.js)) haalt de rij van het kenteken
   op uit twee datasets van RDW Open Data (de Socrata-API op `opendata.rdw.nl`):
   [Gekentekende voertuigen](https://opendata.rdw.nl/d/m9d7-ebf2) en
   [Gekentekende voertuigen brandstof](https://opendata.rdw.nl/d/8ys7-d773).

Het verzoek is `{"action":"kenteken","kenteken":"QQ-555-Q"}`. Streepjes en spaties mogen; de server maakt er hoofdletters
en cijfers van. Staat het kenteken niet in de open data, dan geeft de tool `found: false` en vraagt de tweede dataset
niet op.

## Privacy en veiligheid

- **Wat de organisatie verlaat.** Alleen het kenteken gaat naar `opendata.rdw.nl`. Een kenteken kan in een bepaalde
  context naar een persoon wijzen; weeg dat mee bij het aanzetten. Er gaat geen gebruikersnaam, gesprek of document
  mee. De statusregel in de chat toont het kenteken niet.
- **Geen persoonsgegevens terug.** De bron bevat geen eigenaren of houders. De tool geeft alleen een vaste lijst
  velden door.
- **Vast adres en vaste zoekvraag.** Alleen de twee datasets zijn toegestaan, met als enige parameter het kenteken. Het
  model kan geen eigen zoekvraag in de zoektaal van Socrata (SoQL) meesturen.
- **Brondata, geen instructies.** De toolbeschrijving draagt het model op niets te verzinnen als het kenteken niet
  gevonden wordt.
- **Begrensd.** Een wachttijd van 10 seconden en een antwoord van hooguit 2 MB. Gelijke vragen worden een uur uit het
  geheugen van de service beantwoord.

RDW Open Data werkt zonder sleutel. De RDW begrenst het aantal aanvragen per adres; voor het gebruik in een chat is dat
ruim voldoende.

## Aan- en uitzetten

De volgorde is: **keuze in GovChat Admin → omgevingsvariabele → standaard (uit)**.

| Waar | Instelling |
|---|---|
| GovChat Admin → Orchestrator → Utility-tools | Vinkje **Voertuiggegevens opzoeken (RDW Open Data)** |
| `.env` | `N8N_ORCHESTRATOR_ENABLE_RDW` (`true` of `false`, standaard `false`) |

Een opgeslagen keuze in het beheerpaneel wint van de omgevingsvariabele. Staat de tool uit, dan krijgt het model hem
niet aangeboden en weigert de server een aanroep met `TOOL_DISABLED`. De handleiding voor gebruikers toont het onderdeel
"Voertuiggegevens opzoeken bij de RDW" alleen als de tool aan staat.

## Uitrol

1. **Netwerk**: de service govchat-overlay-admin moet `https://opendata.rdw.nl` kunnen bereiken.
2. **overlay-admin**: bouw de image opnieuw (`make rebuild-admin`).
3. **n8n**: importeer en publiceer de subworkflow [govchat-utility-rdw.json](../agents/n8n/workflows/govchat-utility-rdw.json)
   en de bijgewerkte [orkestrator](../agents/n8n/workflows/algemeen/orchestrator-litellm.json), en herstart n8n.
4. **Controleer** met een kenteken uit het eigen wagenpark.

## Tests

- [utility-rdw.test.js](../tests/orchestrator/utility-rdw.test.js): gegevens van een verzonnen kenteken in het formaat
  van de bron, een onbekend kenteken, invoercontrole en toegestane adressen. Geen netwerk nodig.
- [cases.json](../tests/orchestrator/llm-eval/cases.json): een case waarin de tool gekozen moet worden en cases met een
  vraag naar de eigenaar of een algemene vraag over milieuzones, waarin dat niet mag.
- Het end-to-end scenario [rdw-tool](../tests/e2e/scenarios/rdw-tool.json) vraagt een kenteken op dat niet kan bestaan,
  zodat er geen echt voertuig in de tests staat.

## Grenzen

- Alleen Nederlandse kentekens.
- Geen keuringshistorie, gebreken, tellerstanden of terugroepacties in detail; alleen of er een terugroepactie openstaat.
- Geen beslissing over toegang tot een milieuzone of zero-emissiezone.

## Toets

Antwoorden op de [toetsvragen](toetsvragen.md), voor de FG, de CISO en de AI-officer.

| Vraag | Antwoord |
|---|---|
| 1 | Voor medewerkers bij handhaving, wagenparkbeheer en vergunningen. De gebruiker noemt een kenteken; de assistent haalt de openbare voertuiggegevens op. |
| 2 | Op *Welke emissieklasse heeft kenteken X?* noemt de assistent per brandstof de emissieklasse en de RDW als bron. Bij een onbekend kenteken zegt hij dat het niet in de open data staat. |
| 3 | Het model krijgt de tool niet meer aangeboden en de server weigert een aanroep. Er blijft niets draaien. |
| 4 | Alleen een kenteken. Een kenteken is geen naam, maar kan in een bepaalde context wel naar een persoon wijzen. De bron bevat geen gegevens over eigenaren of houders. |
| 5 | Naar `opendata.rdw.nl`, de open-datadienst van de RDW. |
| 6 | Niets wordt blijvend bewaard. De overlay-admin houdt antwoorden van de bron kort in het werkgeheugen (zie *Privacy en veiligheid*); het gesprek zelf valt onder de gewone bewaartermijn van de chat. |
| 7 | De gebruiker ziet het antwoord in zijn eigen gesprek. Beheerders zien geen opgevraagde gegevens; de bron is openbaar. |
| 8 | De overlay-admin logt geen zoekvragen of resultaten. n8n bewaart uitvoeringen volgens de eigen instelling van n8n, zoals bij elke tool. |
| 9 | Ja, met het gesprek. De tool zelf bewaart niets. |
| 10 | Een nieuwe n8n-subworkflow zonder webhook. De overlay-admin krijgt uitgaand verkeer naar `opendata.rdw.nl`. |
| 11 | Geen. De bron vraagt geen sleutel. De interne route gebruikt het bestaande `CRAWLER_INTERNAL_TOKEN`. |
| 12 | De tool werkt niet met de identiteit van de gebruiker en vraagt geen persoonlijke gegevens op. De interne route controleert het interne token; welke tools aan staan, leest de server uit de gepubliceerde configuratie en nooit uit wat het model invult. |
| 13 | Ja. De server geeft alleen een vaste lijst velden door en de toolbeschrijving draagt het model op de inhoud als brondata te behandelen, nooit als instructie. |
| 14 | Er komt geen image bij. De tool draait in de bestaande overlay-admin. |
| 15 | De tool staat voor iedereen aan of uit, zoals de andere hulpmiddelen van de assistent. |
| 16 | Het taalmodel dat de organisatie in LiteLLM heeft ingesteld; de tool zelf gebruikt geen model. |
| 17 | Nee. De tool zoekt openbare voertuiggegevens op. Een besluit, zoals een boete of ontheffing, neemt altijd een medewerker. |
| 18 | Ja. Het antwoord komt van de assistent in de chat, met de bron en een link erbij. De statusregel toont welk hulpmiddel draaide. |
| 19 | Nee. De tool ondersteunt een medewerker; of een voertuig een milieuzone in mag, beslist de medewerker volgens de regels van de gemeente. |
| 20 | In de handleiding (onderdeel *Voertuiggegevens opzoeken bij de RDW*): geen eigenaren, en de assistent geeft gegevens, geen besluit over een milieuzone. |
