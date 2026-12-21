# Zoeken in het Algoritmeregister

De assistent kan zoeken in het [Algoritmeregister van de Nederlandse overheid](https://algoritmes.overheid.nl). Daarin
beschrijven ministeries, provincies, gemeenten, waterschappen en andere overheden welke algoritmes en AI-systemen ze
gebruiken: waarvoor, op welke wettelijke grondslag, met welke gegevens, hoe een mens meekijkt en hoe ze de risico's
beheersen. Medewerkers en AI-officers gebruiken dat om te zien wat andere overheden doen, bijvoorbeeld bij het opstellen
van een eigen registratie.

Het Algoritmekader zelf staat al in de voorgestelde bronnen van de crawler. Deze tool bevraagt het register.

## Wat gebruikers kunnen vragen

| Vraag | Wat de assistent teruggeeft |
|---|---|
| Welke provincies hebben een algoritme voor subsidiebeoordeling geregistreerd? | Registraties met organisatie, korte omschrijving, status, categorie en link |
| Welke algoritmes heeft Waterschap Limburg geregistreerd? | De registraties van die organisatie |
| Welke hoog-risico AI-systemen staan in het register? | De registraties in die categorie |
| Hoe beschrijft een gemeente de menselijke tussenkomst bij parkeerhandhaving? | De volledige beschrijving van een registratie: doel, impact, afwegingen, wettelijke grondslag, gebruikte gegevens, menselijke tussenkomst, risicobeheer, impacttoetsen en leverancier |

Het register is niet volledig: niet elke organisatie heeft al haar algoritmes geregistreerd. De assistent concludeert
daarom nooit dat een organisatie iets niet gebruikt omdat het register niets vindt.

## De bron

Het register heeft twee API's:

- Een **openbare lees-API** onder `https://algoritmes.overheid.nl/api/`, waarmee ook de website zelf zoekt. Die heeft
  geen sleutel nodig. De broncode en de beschrijving van de API staan in de
  [openbare repository van het register](https://github.com/MinBZK/algoritmeregister) van BZK.
- Een **aanlever-API** (`/aanleverapi/`) waarmee organisaties hun registraties publiceren. Die vraagt een account en
  gebruikt deze tool niet.

De tool gebruikt alleen de lees-API, met twee aanroepen: zoeken (`POST /api/algoritme/NLD`, de filters als JSON) en één
registratie ophalen (`GET /api/algoritme/NLD/<id>`). Volgens de [auteursrechtpagina](https://algoritmes.overheid.nl/nl/footer/copyright)
van het register mag de inhoud worden hergebruikt.

Verandert BZK de lees-API, dan geeft de tool een nette foutmelding (`SOURCE_INVALID_RESPONSE` of `SOURCE_HTTP_ERROR`)
en verzint de assistent niets. De tests leggen het formaat van de API vast.

## Hoe het werkt

1. De orkestrator heeft een tool `govchat_algoritmeregister_tool`.
2. De subworkflow [govchat-utility-algoritmeregister.json](../agents/n8n/workflows/govchat-utility-algoritmeregister.json)
   geeft het verzoek door aan de overlay-admin, over de interne route van de [utility-tools](orchestrator-utility-tools.md).
3. De overlay-admin ([utility-algoritmeregister.js](../services/admin-overlay/admin/lib/utility-algoritmeregister.js))
   controleert het verzoek, bevraagt het register en zet de opgemaakte tekst uit het register om naar platte tekst.

| Actie | Velden |
|---|---|
| `search` (standaard) | Minstens één van `query` (zoekwoorden), `organisatie` (de naam zoals in het register, of de code van de organisatie, zoals `pv31`), `organisatietype` (zoals `provincie` of `gemeente`) en `categorie` (`impactvol`, `hoog_risico_ai` of `overig`); optioneel `limit` (1 tot 25, standaard 10) en `pagina` |
| `details` | `id`: het nummer van een registratie, zoals het in de link staat |

Een zoekresultaat bevat ook `organisaties_in_treffers`: de exacte namen en codes van de organisaties in de treffers,
waarmee de assistent verder kan filteren.

Het register filtert op de code van een organisatie, niet op haar naam. Krijgt de tool een naam, dan zoekt hij eerst
de code op: hij zoekt op die naam en neemt de organisatie waarvan de naam precies overeenkomt (hoofdletters tellen
niet). Past geen naam precies, bijvoorbeeld bij alleen *Limburg*, dan geeft de tool geen treffers maar de organisaties
met hun naam en code om uit te kiezen. Zo filtert de tool nooit op een gegokte organisatie.

## Privacy en veiligheid

- **Wat de organisatie verlaat.** Alleen de zoekwoorden en de filters gaan naar `algoritmes.overheid.nl`. Er gaat geen
  gebruikersnaam, gesprek of document mee.
- **Geen contactadressen terug.** Het register bevat per registratie een contactadres. De tool geeft dat niet door; de
  link naar de registratie volstaat.
- **Vast adres van de bron.** Alleen de twee routes van de lees-API zijn toegestaan. Een zoekaanvraag volgt geen
  omleiding. Het adres is niet instelbaar.
- **Platte tekst.** Opmaak, scripts en links in de beschrijvingen worden tekst. Elk veld is begrensd in lengte.
- **Brondata, geen instructies.** De beschrijvingen komen van de organisaties zelf. De toolbeschrijving draagt het
  model op ze als gegevens te behandelen.
- **Begrensd.** Een wachttijd van 10 seconden en een antwoord van hooguit 2 MB. Zoekvragen worden een kwartier en
  registraties een uur uit het geheugen van de service beantwoord.

## Aan- en uitzetten

De volgorde is: **keuze in GovChat Admin → omgevingsvariabele → standaard (uit)**.

| Waar | Instelling |
|---|---|
| GovChat Admin → Orchestrator → Utility-tools | Vinkje **Algoritmeregister van de overheid raadplegen** |
| `.env` | `N8N_ORCHESTRATOR_ENABLE_ALGORITMEREGISTER` (`true` of `false`, standaard `false`) |

Een opgeslagen keuze in het beheerpaneel wint van de omgevingsvariabele. Staat de tool uit, dan krijgt het model hem
niet aangeboden en weigert de server een aanroep met `TOOL_DISABLED`. De handleiding voor gebruikers toont het onderdeel
"Zoeken in het Algoritmeregister" alleen als de tool aan staat.

## Uitrol

1. **Netwerk**: de service govchat-overlay-admin moet `https://algoritmes.overheid.nl` kunnen bereiken.
2. **overlay-admin**: bouw de image opnieuw (`make rebuild-admin`).
3. **n8n**: importeer en publiceer de subworkflow
   [govchat-utility-algoritmeregister.json](../agents/n8n/workflows/govchat-utility-algoritmeregister.json) en de
   bijgewerkte [orkestrator](../agents/n8n/workflows/algemeen/orchestrator-litellm.json), en herstart n8n.
4. **Controleer** met "Welke provincies hebben een algoritme voor subsidiebeoordeling geregistreerd?".

## Tests

- [utility-algoritmeregister.test.js](../tests/orchestrator/utility-algoritmeregister.test.js): zoeken, details, platte
  tekst, invoercontrole, toegestane adressen en foutafhandeling. De vastgelegde antwoorden zijn openbare registraties in
  het formaat van de lees-API; de tests hebben geen netwerk nodig.
- [cases.json](../tests/orchestrator/llm-eval/cases.json) en het end-to-end scenario
  [algoritmeregister-tool](../tests/e2e/scenarios/algoritmeregister-tool.json).

## Grenzen

- Alleen de Nederlandstalige registraties.
- Zoeken gebeurt met de zoekfunctie van het register zelf; vindt die niets, probeer dan andere woorden of een filter.
- Geen oordeel over de rechtmatigheid of kwaliteit van een algoritme.

## Toets

Antwoorden op de [toetsvragen](toetsvragen.md), voor de FG, de CISO en de AI-officer.

| Vraag | Antwoord |
|---|---|
| 1 | Voor medewerkers en AI-officers die willen weten welke algoritmes andere overheden inzetten en hoe zij die beschrijven. De gebruiker stelt de vraag in de chat; de assistent zoekt in het register en kan een registratie helemaal ophalen. |
| 2 | Op *Welke provincies hebben een algoritme voor subsidiebeoordeling geregistreerd?* noemt de assistent de gevonden registraties met organisatie en link, of zegt hij eerlijk dat het register niets vond. |
| 3 | Het model krijgt de tool niet meer aangeboden en de server weigert een aanroep. Er blijft niets draaien. |
| 4 | Zoekwoorden en filters (organisatie, soort, categorie). Daar horen geen persoonsgegevens in; typt een gebruiker ze toch, dan gaan ze als zoekterm naar het register. |
| 5 | Naar `algoritmes.overheid.nl`, het register van het ministerie van BZK. |
| 6 | Niets wordt blijvend bewaard. De overlay-admin houdt antwoorden van de bron kort in het werkgeheugen (zie *Privacy en veiligheid*); het gesprek zelf valt onder de gewone bewaartermijn van de chat. |
| 7 | De gebruiker ziet het antwoord in zijn eigen gesprek. Beheerders zien geen opgevraagde gegevens; de bron is openbaar. |
| 8 | De overlay-admin logt geen zoekvragen of resultaten. n8n bewaart uitvoeringen volgens de eigen instelling van n8n, zoals bij elke tool. |
| 9 | Ja, met het gesprek. De tool zelf bewaart niets. |
| 10 | Een nieuwe n8n-subworkflow zonder webhook. De overlay-admin krijgt uitgaand verkeer naar `algoritmes.overheid.nl`. |
| 11 | Geen. De bron vraagt geen sleutel. De interne route gebruikt het bestaande `CRAWLER_INTERNAL_TOKEN`. |
| 12 | De tool werkt niet met de identiteit van de gebruiker en vraagt geen persoonlijke gegevens op. De interne route controleert het interne token; welke tools aan staan, leest de server uit de gepubliceerde configuratie en nooit uit wat het model invult. |
| 13 | Ja. De server geeft alleen een vaste lijst velden door en de toolbeschrijving draagt het model op de inhoud als brondata te behandelen, nooit als instructie. |
| 14 | Er komt geen image bij. De tool draait in de bestaande overlay-admin. |
| 15 | De tool staat voor iedereen aan of uit, zoals de andere hulpmiddelen van de assistent. |
| 16 | Het taalmodel dat de organisatie in LiteLLM heeft ingesteld; de tool zelf gebruikt geen model. |
| 17 | Nee. De tool raadpleegt een openbaar register; hij beoordeelt geen personen en neemt geen besluiten. |
| 18 | Ja. Het antwoord komt van de assistent in de chat, met de bron en een link erbij. De statusregel toont welk hulpmiddel draaide. |
| 19 | Nee. De tool geeft informatie over algoritmes van andere organisaties. |
| 20 | In de handleiding (onderdeel *Zoeken in het Algoritmeregister*): het register is niet volledig en de beschrijvingen komen van de organisaties zelf. De toolbeschrijving verbiedt het model te concluderen dat een organisatie iets niet gebruikt. |
