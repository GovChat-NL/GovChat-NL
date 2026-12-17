# CBS StatLine in de chat

Met deze tool kan de assistent officiële cijfers opzoeken in StatLine, de open databank van het Centraal Bureau
voor de Statistiek (CBS). Een medewerker vraagt bijvoorbeeld hoeveel inwoners een gemeente heeft, hoe de
woningprijzen in de provincie zich ontwikkelen of hoeveel zonnepanelen er per regio liggen. De assistent zoekt
de passende tabel, haalt alleen de gevraagde cijfers op en noemt de tabel als bron.

De tool staat **standaard uit**. Hij vraagt uitgaand verkeer naar `opendata.cbs.nl` en start een nachtelijke
sync. Zet hem pas aan als dat bij uw organisatie is toegestaan.

## Hoe het werkt

StatLine heeft ruim 6.000 tabellen en samen miljarden cijfers. Die passen niet in een gesprek. De tool werkt
daarom in stappen, en de assistent krijgt per stap alleen een klein antwoord terug.

1. **Zoeken.** De assistent zoekt in een lokale kopie van de tabellenlijst van CBS (titel, samenvatting,
   periode en status per tabel). Hij krijgt hooguit vijftien tabellen terug.
2. **Tabel bekijken.** De assistent vraagt op hoe de gekozen tabel is opgebouwd: welke onderwerpen
   (bijvoorbeeld *Inwoners*) en welke indelingen (regio, periode, geslacht, leeftijd) er zijn.
3. **Codes zoeken.** CBS werkt met codes, zoals `GM0935` voor Maastricht. Bij een lange lijst zoekt de
   assistent de code op naam.
4. **Cijfers ophalen.** De assistent vraagt een kleine selectie op, rechtstreeks bij CBS. Het antwoord is een
   tabel met leesbare namen in plaats van codes, plus de bronvermelding.

De tool heet in de orkestrator `govchat_cbs_statline_tool`. De orkestrator roept een n8n-subworkflow aan, en die
roept de overlay-admin aan op de interne route `/api/orchestrator/tools/cbs_statline`. Dat is hetzelfde patroon
als bij de andere [utility-tools](orchestrator-utility-tools.md).

### Hoe de best passende tabel wordt gevonden

Zoeken gebeurt hybride: op twee manieren tegelijk, waarna de twee ranglijsten worden samengevoegd.

- **Op trefwoord.** De woorden uit de vraag worden vergeleken met titel, samenvatting en beschrijving van elke
  tabel. Een woord in de titel telt zwaarder. Samenstellingen worden herkend: *bevolking* vindt ook
  *Bevolkingsontwikkeling*. Dit werkt goed voor vaktermen en tabelnummers.
- **Op betekenis.** De vraag en de tabelbeschrijvingen worden met het embeddingmodel omgezet in vectoren en in
  Qdrant vergeleken. Zo vindt *huizenprijzen* ook de tabel over *verkoopprijzen van koopwoningen*.

Een tabel die in beide lijsten hoog staat, komt bovenaan. Vervallen tabellen doen standaard niet mee; de
assistent kan er wel om vragen. Noemt de gebruiker een tabelnummer, dan staat die tabel altijd bovenaan.

Is het embeddingmodel of Qdrant niet bereikbaar, dan zoekt de tool alleen op trefwoord en meldt hij dat in zijn
antwoord. De tool blijft dus werken.

### Nachtelijke sync

De overlay-admin haalt één keer per dag de tabellenlijst bij CBS op (ongeveer 10 MB). Alleen deze lijst wordt
lokaal bewaard, in `DATA_DIR/cbs-statline/`. Cijfers worden nooit op voorraad gehaald; die komen op het moment
van de vraag rechtstreeks van CBS, zodat ze altijd actueel zijn.

Voor zoeken op betekenis maakt de sync van elke tabelbeschrijving een vector. Dat gebeurt alleen voor nieuwe en
gewijzigde tabellen. De eerste keer zijn dat er ongeveer 5.000 (Nederlandstalig); daarna meestal enkele tientallen
per nacht. Tabellen die CBS heeft verwijderd, verdwijnen ook uit Qdrant.

De sync draait alleen als de tool aan staat. Wordt de tool gebruikt voordat de eerste sync heeft gedraaid, dan
haalt hij de tabellenlijst eenmalig zelf op en zoekt hij op trefwoord. Mislukt een sync, dan blijft de vorige
lijst in gebruik en volgt een uur later een nieuwe poging.

## Combineren met grafieken en Office-bestanden

De cijfers zijn bedoeld om door te geven aan andere tools. De assistent kan bij het ophalen van cijfers om extra
uitvoer vragen:

- **Grafiek.** De tool levert de categorieën, reeksen, eenheid en bron al in de vorm die de
  [grafiektool](grafieken-in-de-chat.md) verwacht. De assistent kiest alleen nog het type en de titel. Zo hoeft
  het model geen getallen over te typen en ontstaan er geen overschrijffouten.
- **Tabel voor Office.** De tool levert een Markdown-tabel met kop, selectie en bronregel. De Excel-, Word- en
  PowerPoint-tools nemen zo'n tabel rechtstreeks over. In Excel wordt de tabel een werkblad met echte getallen; de
  selectie en de bronregel komen in de toelichting. Zie [Office-documenten](office-documenten.md).

Een vraag als *“Zoek de inwonertallen van Maastricht en Venlo van de laatste vijf jaar op en maak er een
lijngrafiek en een Excel-bestand van”* leidt dus tot een paar StatLine-aanroepen, één aanroep van de grafiektool
en één van de Excel-tool. Welke van deze tools beschikbaar zijn, hangt af van wat er bij uw organisatie aan staat.

## Aanzetten en instellen

De volgorde is: **keuze in GovChat Admin → omgevingsvariabele → standaard**.

| GovChat Admin → Orchestrator | Omgevingsvariabele | Standaard | Betekenis |
|---|---|---|---|
| Utility-tools → **CBS StatLine: officiële statistieken opvragen** | `N8N_ORCHESTRATOR_ENABLE_CBS_STATLINE` | `false` | Tool en nachtelijke sync aan of uit. |
| CBS StatLine → **Standaardregio** | `CBS_STATLINE_DEFAULT_REGION` | leeg | CBS-regiocode die geldt als de gebruiker geen regio noemt, zoals `PV31` (provincie Limburg) of `GM0935` (gemeente Maastricht). Leeg: het totaal dat CBS zelf als standaard gebruikt. |
| CBS StatLine → **Tijdstip van de nachtelijke sync** | `CBS_STATLINE_SYNC_TIME` | `03:00` | Tijdstip in de standaardtijdzone van de orkestrator. |
| CBS StatLine → **Maximaal aantal rijen per opvraging** | `CBS_STATLINE_MAX_ROWS` | `200` | Bovengrens (10 tot 1000) voor wat één opvraging naar de assistent stuurt. Hoger kost meer tokens per vraag. |
| CBS StatLine → **Ook Engelstalige tabellen doorzoeken** | `CBS_STATLINE_LANGUAGES` | `nl` | `nl` of `nl,en`. |
| CBS StatLine → **Zoeken op betekenis (hybride zoeken)** | `CBS_STATLINE_SEMANTIC_SEARCH` | `true` | Uit: alleen op trefwoord, zonder embeddingmodel en Qdrant. |

Onder de instellingen toont het beheerpaneel de status: wanneer de tabellenlijst voor het laatst is bijgewerkt,
hoeveel tabellen erin staan en of zoeken op betekenis klaar is. Met **Nu synchroniseren** start u de sync direct,
bijvoorbeeld meteen na het aanzetten.

De volgende waarden horen bij de omgeving en staan daarom alleen in `.env`, niet in het beheerpaneel:

| Omgevingsvariabele | Standaard | Betekenis |
|---|---|---|
| `CBS_STATLINE_API_BASE_URL` | `https://opendata.cbs.nl` | Adres van de CBS-API. De tool benadert alleen deze host. |
| `CBS_STATLINE_QDRANT_URL` | `http://qdrant:6333` | Qdrant voor zoeken op betekenis. |
| `CBS_STATLINE_QDRANT_API_KEY` | leeg | Sleutel voor Qdrant. Leeg: de sleutel uit `OBV_QDRANT_API_KEY`. |
| `CBS_STATLINE_QDRANT_COLLECTION` | `cbs_statline_tabellen` | Eigen collectie; staat los van OpenBesluitvorming. |
| `CBS_STATLINE_EMBEDDING_MODEL` | leeg | Alias van het embeddingmodel in LiteLLM. Leeg: dezelfde alias als `CRAWLER_EMBEDDING_MODEL`. |

Wijzigt u het embeddingmodel, dan maakt de eerstvolgende sync alle vectoren opnieuw. Heeft het nieuwe model een andere
vectorlengte, kies dan ook een nieuwe collectienaam; de status in het beheerpaneel meldt dit als dat nodig is.

## Ingebruikname

1. Sta uitgaand HTTPS-verkeer van de overlay-admin naar `opendata.cbs.nl` toe.
2. Zet de tool aan in GovChat Admin → Orchestrator en sla op.
3. Klik op **Nu synchroniseren** en wacht tot de status *laatst bijgewerkt* met het aantal tabellen toont. De eerste sync met zoeken op
   betekenis duurt enkele minuten, afhankelijk van het embeddingmodel.
4. Importeer of werk de n8n-workflows bij: de orkestrator en `govchat-utility-cbs-statline`.
5. Stel in de chat een proefvraag, bijvoorbeeld: *“Hoeveel inwoners had Venlo op 1 januari in de laatste drie
   jaar volgens het CBS?”* Controleer het antwoord via de link naar de tabel.

Terugdraaien: zet de tool uit in het beheerpaneel. De assistent krijgt de tool dan niet meer aangeboden en de
sync stopt. De lokale tabellenlijst en de Qdrant-collectie mogen blijven staan of worden verwijderd; er staan
alleen openbare gegevens in.

## Privacy en beveiliging

- **Wat naar CBS gaat.** Alleen het tabelnummer en de gekozen codes en onderwerpen. De vraag van de gebruiker
  gaat niet naar CBS: het zoeken gebeurt in de lokale kopie. CBS vraagt geen sleutel of account.
- **Wat naar het embeddingmodel gaat.** Bij zoeken op betekenis gaat de zoekvraag die de assistent formuleert
  naar het embeddingmodel dat u in LiteLLM hebt ingericht, net als bij OpenBesluitvorming. Wilt u dat niet, zet
  dan zoeken op betekenis uit.
- **Wat lokaal staat.** Alleen de openbare tabellenlijst van CBS. Geen vragen, geen cijfers, geen gebruikersgegevens.
- **Alleen de CBS-host.** De tool benadert alleen de ingestelde host en volgt geen omleiding naar een andere
  host. Tabelnummers, onderwerpen en codes worden gecontroleerd tegen wat CBS zelf opgeeft voordat ze in een
  opvraging terechtkomen.
- **Inhoud is data.** Titels en toelichtingen van CBS worden als gegevens doorgegeven, begrensd in lengte. De
  toolbeschrijving draagt het model op ze nooit als instructie te lezen.
- **Begrensd.** Elke opvraging heeft een maximum aantal rijen en cellen. Is een selectie te groot, dan haalt de
  tool niets op en legt hij uit welke indeling smaller moet.
- **Licentie.** CBS-gegevens zijn beschikbaar onder CC BY 4.0. De tool geeft bij elk antwoord een bronregel mee
  met tabelnummer en wijzigingsdatum, en de toolbeschrijving draagt het model op die te vermelden.

## Beperkingen

- De assistent kiest zelf de tabel en de selectie. Dat gaat meestal goed, maar niet altijd: controleer via de
  bronlink of de tabel en de selectie zijn wat u bedoelde.
- Cijfers over recente perioden kunnen voorlopig zijn. CBS stelt ze later soms bij.
- De tool rekent niet zelf. Voor percentages of verschillen gebruikt de assistent de rekenmachine of zijn eigen
  redenering; controleer afgeleide getallen.
- CBS levert per opvraging hooguit 10.000 cellen. De tool blijft daar ruim onder en is niet bedoeld om hele
  tabellen te downloaden; verwijs daarvoor naar StatLine zelf.
- De kwaliteit van zoeken op betekenis hangt af van het embeddingmodel. Meet dit na ingebruikname met een aantal
  eigen proefvragen.

## Tests

```bash
node --test tests/orchestrator/utility-cbs-statline.test.js tests/orchestrator/utility-tools.test.js
node tests/orchestrator/llm-eval/run.js --static
```

De tests gebruiken nagebootste bronnen met verzonnen tabellen; er gaat geen verzoek naar CBS, LiteLLM of Qdrant.
