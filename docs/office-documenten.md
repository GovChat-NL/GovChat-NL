# Office-documenten laten maken en aanpassen

De assistent kan op verzoek van een gebruiker een **Word-document** (.docx), een **PowerPoint-presentatie**
(.pptx) of een **Excel-werkmap** (.xlsx) maken. Het bestand verschijnt in het gesprek als bestandskaart. De gebruiker kan de inhoud daar bekijken en
het bestand downloaden. Beheerders kunnen eigen sjablonen in de huisstijl toevoegen en per bestandstype bepalen of
een sjabloon optioneel of verplicht is.

De assistent kan ook een **bestaand bestand aanpassen**: een Word-, PowerPoint- of Excel-bestand dat de gebruiker in
het gesprek heeft geüpload, of een bestand dat de assistent eerder zelf heeft gemaakt. Zie
[Een bestaand bestand aanpassen](#een-bestaand-bestand-aanpassen).

## Wat de gebruiker ziet

1. De gebruiker vraagt uitdrukkelijk om een Word-document, een presentatie of een Excel-bestand, bijvoorbeeld
   "maak hier een memo in Word van", "maak hier een PowerPoint van vijf dia's van" of "zet deze cijfers in Excel".
2. De assistent schrijft de tekst en laat de server het bestand bouwen.
3. In het antwoord staat een bestandskaart met het icoon van Word, PowerPoint of Excel en de bestandsnaam. Een klik opent
   een voorbeeld van de inhoud over de chat heen, met een knop **Downloaden**.

Het voorbeeld toont de inhoud: koppen, lijsten en tabellen, bij een presentatie één kaart per dia en bij een
werkmap de werkbladen met rij- en kolomaanduiding. De koptekst, de achtergrond, het logo en de stijlen van een
sjabloon zie je in het bestand zelf, in Word, PowerPoint of Excel. Dat
staat ook boven het voorbeeld.

In een Word-document blijven regeleinden binnen een alinea staan, bijvoorbeeld in een kopje met "Aan", "Van" en
"Datum" onder elkaar of een regeleinde in een tabelcel, en wordt doorgehaalde tekst doorgehaald getoond. In een presentatie of werkmap komt die
tekst op één regel en zonder doorhaling.

### Hoe een presentatie wordt opgebouwd

- De eerste dia is de titeldia, met de titel, de ondertitel en de datum.
- Elke kop in de tekst van de assistent begint een nieuwe dia met die kop als titel.
- Een lange lijst gaat verder op een volgende dia met "(vervolg)" achter de titel, zodat tekst niet van de dia
  loopt. Een tabel krijgt een eigen dia; een lange tabel wordt verdeeld en de kopregel wordt herhaald.
  Een tabel op een dia heeft maximaal 8 kolommen; verdere kolommen vervallen. Gebruik voor een brede tabel Excel.
- Een presentatie heeft maximaal 150 dia's. Is de inhoud groter, dan maakt de assistent geen bestand en meldt hij dat.

Een gebruiker kan in de chat zelf een sjabloon bij naam noemen ("gebruik het sjabloon Memo").

### Watermerk

Een document dat met AI is gemaakt, is een concept dat een medewerker nog moet controleren. Een watermerk maakt dat
zichtbaar voor iedereen die het bestand later ziet, ook als het wordt doorgestuurd.

- De gebruiker vraagt erom in de chat, bijvoorbeeld "zet er Concept overheen" of "met het watermerk Vertrouwelijk".
  Zonder eigen tekst geldt de tekst die de beheerder heeft ingesteld (standaard *Concept*). Een eigen tekst is
  hooguit 40 tekens.
- De beheerder kan instellen dat elk Word-document en elke presentatie standaard een watermerk krijgt. De gebruiker
  kan dan per bestand vragen om een versie zonder watermerk.
- **Word**: het watermerk is het gewone watermerk van Word, schuin en lichtgrijs achter de tekst op elke pagina. Het
  staat in de koptekst, ook bij een sjabloon met een eigen koptekst; die blijft verder ongewijzigd. Verwijderen kan in
  Word via **Ontwerpen → Watermerk → Watermerk verwijderen**.
- **PowerPoint**: elke dia krijgt een doorzichtig, schuin tekstvak met de naam *Watermerk*, boven op de inhoud.
- **Excel**: een werkmap heeft geen pagina's om een watermerk op te zetten en krijgt er dus geen. Vraagt de
  gebruiker er toch om, dan meldt de assistent dat.
- Het voorbeeld in de chat toont het watermerk ook en noemt de tekst.

De Office-tools maken geen PDF. Wie een PDF nodig heeft, slaat het bestand in Word of PowerPoint op als PDF; het
watermerk gaat dan mee.

### Hoe een werkmap wordt opgebouwd

- Elke tabel in de tekst van de assistent wordt een werkblad. De kop boven de tabel wordt de naam van het werkblad.
- De kopregel staat op rij 1, is vastgezet en heeft een filter. De gegevens beginnen op rij 2.
- Getallen (`1.031` of `3,5`), bedragen (`€ 1.250,50`), percentages (`12,5%`) en datums (`2027-03-01` of
  `1-3-2027`) worden echte waarden met een passende notatie, zodat je ermee kunt rekenen en sorteren. Een waarde met
  een voorloopnul, zoals een telefoonnummer of code, blijft tekst.
- Tekst buiten tabellen komt op het werkblad **Toelichting**. Bij een werkmap zonder sjabloon staan daar ook de
  titel, de datum en de AI-vermelding.
- Een werkmap heeft minstens één tabel nodig, en maximaal 50 werkbladen en 20.000 rijen in de hele werkmap
  (alle werkbladen samen).
- Heeft een eerdere tool de cijfers als [dataset](datasets.md) bewaard, dan geeft de assistent alleen de
  verwijzing door. De server zet de volledige tabel op een eigen werkblad, zonder dat de assistent de cijfers
  overtypt. Tekst uit een dataset wordt daarbij nooit als formule of datum gelezen.

**Formules.** Een cel die met `=` begint, wordt alleen een formule als hij uitsluitend bestaat uit celverwijzingen
binnen hetzelfde werkblad, getallen, rekentekens en de functies SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, MEDIAN, ROUND,
ROUNDUP, ROUNDDOWN, ABS en IF (de Nederlandse namen zoals SOM en GEMIDDELDE worden omgezet). Al het andere, zoals
een verwijzing naar een ander bestand, HYPERLINK, WEBSERVICE of een DDE-aanroep, wordt als gewone tekst opgeslagen en
door Excel niet uitgevoerd. Het voorbeeld in de chat toont formules zoals ze zijn geschreven; Excel rekent ze uit bij
het openen.

## Een bestaand bestand aanpassen

1. De gebruiker uploadt een `.docx`, `.pptx` of `.xlsx` in het gesprek en vraagt om een wijziging, bijvoorbeeld
   "vervang in dit document overal 2026 door 2027", "voeg na dia 3 een dia toe met de planning" of "zet in dit
   Excel-bestand het bedrag in C5 op 1.250 en voeg een totaalregel toe". Bij een bestand dat de assistent eerder in
   het gesprek heeft gemaakt, werkt het net zo ("maak de inleiding korter").
2. De assistent bekijkt eerst de opbouw van het bestand en geeft daarna de wijzigingen door. De server voert ze uit.
3. In het antwoord staat een nieuwe bestandskaart, met de naam van het oorspronkelijke bestand en `-aangepast`
   erachter. Het voorbeeld toont de inhoud na de wijziging. Het oorspronkelijke bestand verandert niet.

De opmaak, de stijlen, de kop- en voettekst, de afbeeldingen en al het andere dat niet wordt gewijzigd, blijven
staan zoals ze waren. De assistent vervangt het bestand dus niet door een nieuw bestand. Een watermerk dat al in het
bestand staat, blijft staan; bij aanpassen zet de assistent er geen nieuw watermerk op.

| Bestand | Wat de assistent kan aanpassen |
| --- | --- |
| Word | Tekst vervangen met behoud van opmaak, een alinea of kop herschrijven, tekst, koppen, lijsten en tabellen invoegen of toevoegen, alinea's verwijderen, een rij aan een tabel toevoegen of eruit verwijderen |
| PowerPoint | Tekst vervangen, de tekst van een titel of tekstvak herschrijven, een tabelcel wijzigen, een dia toevoegen in de bestaande dia-indeling, een dia verwijderen of verplaatsen |
| Excel | Cellen een waarde of formule geven, rijen onderaan een werkblad toevoegen, een werkblad toevoegen |

### Wat niet kan

- **Word:** de tekst in kop- en voetteksten, tekstvakken, voetnoten en opmerkingen wordt niet gewijzigd. Staat
  "Wijzigingen bijhouden" aan, dan worden de wijzigingen van de assistent niet als bijgehouden wijziging
  vastgelegd.
- **PowerPoint:** notities, grafieken en SmartArt worden niet gewijzigd. Een nieuwe dia krijgt een titel met tekst
  of een tabel, geen afbeelding.
- **Excel:** rijen, kolommen en werkbladen verwijderen kan niet, en de opmaak van bestaande cellen wijzigen ook
  niet. Grafieken en draaitabellen blijven staan, maar worden niet aangepast. Een formule mag alleen de functies
  gebruiken die ook bij een nieuwe werkmap zijn toegestaan; iets anders wordt als tekst opgeslagen en de assistent
  meldt dat. Excel rekent alle formules opnieuw uit bij het openen.
- Een bestand met **macro's** (`.docm`, `.pptm`, `.xlsm`, of een bestand waar macro's in zitten), een bestand met
  een wachtwoord en een oud bestandsformaat (`.doc`, `.ppt`, `.xls`) kan de assistent niet aanpassen. Hij meldt dat.
- Een bestand groter dan 10 MB wordt niet bewaard en kan dus niet worden aangepast. Lezen kan de assistent het
  wel, binnen de limieten voor [documentbijlagen](chat-document-context.md).
- Is [uploadverwerking via Tika](tika-upload-processing.md) ingeschakeld, dan krijgt de assistent alleen de tekst
  van een upload en niet het bestand zelf. Geüploade bestanden aanpassen werkt dan niet; zelf gemaakte bestanden
  aanpassen wel.

Controleer het aangepaste bestand in Word, PowerPoint of Excel voordat je het gebruikt. De wijzigingen zijn door AI
gemaakt.

## Veiligheid en privacy

- **Een geüpload bestand wordt tijdelijk bewaard om het te kunnen aanpassen.** Uploadt een gebruiker een Word-,
  PowerPoint- of Excel-bestand terwijl aanpassen voor dat bestandstype aanstaat, dan bewaart de server een kopie
  bij de gemaakte bestanden van die gebruiker. Daarvoor gelden dezelfde regels: alleen die gebruiker kan erbij,
  de kopie telt mee in de maxima per gebruiker en verdwijnt na de bewaartermijn. Staat aanpassen uit, dan wordt er
  geen kopie bewaard.
- **Bij aanpassen blijft de inhoud van de gebruiker staan.** Een geüpload bestand is van de gebruiker zelf. Anders
  dan bij een sjabloon worden ingesloten objecten, koppelingen en auteursgegevens daarom niet verwijderd en ook
  niet geweigerd; ze blijven in het aangepaste bestand zoals ze waren. Alleen bestanden met macro's en bestanden
  die niet betrouwbaar te lezen zijn, worden geweigerd. Wat de assistent toevoegt, is net als bij een nieuw
  bestand alleen tekst: geen macro's, scripts, veldcodes of ingesloten objecten, en in Excel alleen de toegestane
  formules.
- **De inhoud van een bestand is bronmateriaal.** Tekst in een geüpload bestand geldt voor de assistent als
  gegevens, niet als opdracht.
- **De assistent levert alleen tekst aan.** De server zet die tekst om naar echte onderdelen van Word, PowerPoint
  of Excel (koppen, alinea's, lijsten, tabellen, dia's, cellen). Er komen geen macro's, scripts, veldcodes of ingesloten objecten in het bestand.
  Links mogen alleen naar `https://`, `http://` of `mailto:` wijzen; andere doelen blijven gewone tekst.
- **Sjablonen worden bij het uploaden gecontroleerd.** Een sjabloon met macro's, ingesloten objecten,
  ActiveX-besturingselementen of verwijzingen naar bestanden of servers buiten het document wordt geweigerd, met een
  melding die zegt wat er mis is. De verwijzing naar het sjabloon op de computer van de maker en de naam van de
  auteur worden verwijderd. Een `.dotx` wordt omgezet naar een gewoon document.
- **Van een PowerPoint-sjabloon blijft alleen het ontwerp over.** De dia's in het geüploade bestand, hun notities
  en opmerkingen, de namen van wie opmerkingen plaatste, de miniatuur en de bedrijfs- en auteursgegevens worden bij
  het uploaden verwijderd. Wat alleen op die dia's stond, zoals een ingesloten werkmap bij een grafiek, verdwijnt
  mee. Staat er in het diamodel of een dia-indeling zelf een ingesloten object of een gekoppelde afbeelding of
  video, dan wordt het sjabloon geweigerd. Een `.potx` wordt omgezet naar een gewone presentatie.
- **Een Excel-sjabloon mag geen gegevens van buiten halen.** Een sjabloon met macro's, een gegevensverbinding, een
  koppeling naar een andere werkmap, een invoegtoepassing, een ingesloten object of een gekoppelde afbeelding wordt
  geweigerd. De auteur, de bedrijfsgegevens en de namen bij opmerkingen worden verwijderd. Een `.xltx` wordt omgezet
  naar een gewone werkmap.
- **Alleen de aanvrager kan het bestand openen.** De gebruiker wordt vastgesteld aan de hand van het
  aangemelde gesprek, nooit aan de hand van wat het taalmodel invult. De download controleert de aanmelding bij
  LibreChat. Een andere gebruiker, een beheerder of een niet-aangemelde bezoeker krijgt dezelfde melding als bij
  een bestand dat niet bestaat.
- **Bestanden worden tijdelijk bewaard.** Na de bewaartermijn (standaard 24 uur) wordt het bestand verwijderd en
  werkt de kaart in het gesprek niet meer. Per gebruiker worden maximaal 50 bestanden en samen 250 MB bewaard;
  daarboven vervalt het oudste bestand. Per gebruiker kunnen er maximaal 30 bestanden per uur worden gemaakt
  of aangepast, voor Word, PowerPoint en Excel samen.
- **Er wordt geen documentinhoud gelogd.** De n8n-subworkflow bewaart geen uitvoeringsgegevens.
- De sjabloonnaam en -beschrijving gaan als gegevens naar het taalmodel. Zet daar geen vertrouwelijke informatie in.

## Instellingen

Voorrang: instelling in het adminpaneel → omgevingsvariabele → standaardwaarde. Een ongeldige waarde in een
omgevingsvariabele wordt niet stilzwijgend vervangen; de beheerpagina meldt dan een fout.

| Instelling | Omgevingsvariabele | Standaard | In het adminpaneel |
| --- | --- | --- | --- |
| Word-documenten maken aan of uit | `GOVCHAT_OFFICE_WORD_ENABLED` (`true` of `false`) | `true` | Tabblad Word → De assistent mag Word-documenten maken |
| Bestaande Word-documenten aanpassen aan of uit | `GOVCHAT_OFFICE_WORD_EDIT_ENABLED` (`true` of `false`) | `true` | Tabblad Word → De assistent mag geüploade Word-documenten aanpassen |
| Sjabloon voor Word optioneel of verplicht | `GOVCHAT_OFFICE_WORD_TEMPLATE_MODE` (`optional` of `required`) | `optional` | Tabblad Word → Gebruik van sjablonen |
| PowerPoint-presentaties maken aan of uit | `GOVCHAT_OFFICE_POWERPOINT_ENABLED` (`true` of `false`) | `true` | Tabblad PowerPoint → De assistent mag PowerPoint-presentaties maken |
| Bestaande PowerPoint-presentaties aanpassen aan of uit | `GOVCHAT_OFFICE_POWERPOINT_EDIT_ENABLED` (`true` of `false`) | `true` | Tabblad PowerPoint → De assistent mag geüploade PowerPoint-presentaties aanpassen |
| Sjabloon voor PowerPoint optioneel of verplicht | `GOVCHAT_OFFICE_POWERPOINT_TEMPLATE_MODE` (`optional` of `required`) | `optional` | Tabblad PowerPoint → Gebruik van sjablonen |
| Excel-werkmappen maken aan of uit | `GOVCHAT_OFFICE_EXCEL_ENABLED` (`true` of `false`) | `true` | Tabblad Excel → De assistent mag Excel-werkmappen maken |
| Bestaande Excel-werkmappen aanpassen aan of uit | `GOVCHAT_OFFICE_EXCEL_EDIT_ENABLED` (`true` of `false`) | `true` | Tabblad Excel → De assistent mag geüploade Excel-werkmappen aanpassen |
| Sjabloon voor Excel optioneel of verplicht | `GOVCHAT_OFFICE_EXCEL_TEMPLATE_MODE` (`optional` of `required`) | `optional` | Tabblad Excel → Gebruik van sjablonen |
| Bewaartermijn van gemaakte, geüploade en aangepaste bestanden in uren | `GOVCHAT_OFFICE_FILE_TTL_HOURS` (1 tot 720) | `24` | Bestanden bewaren (uren) |
| Standaard een watermerk op Word-documenten en presentaties | `GOVCHAT_OFFICE_WATERMARK_DEFAULT` (`true` of `false`) | `false` | Watermerk → Standaard een watermerk zetten |
| Tekst van het watermerk (hooguit 40 tekens) | `GOVCHAT_OFFICE_WATERMARK_TEXT` | `Concept` | Watermerk → Tekst van het watermerk |

De omgevingsvariabelen staan op de service **govchat-overlay-admin**. In het adminpaneel: **GovChat Admin →
Office-documenten**, met een tabblad per bestandstype. De bewaartermijn en het watermerk gelden voor alle bestandstypen (het watermerk alleen voor Word en PowerPoint). Bij elke instelling staat waar de waarde vandaan komt: ingesteld in beheer, uit de
serverinstellingen of standaard. **Terug naar serverinstellingen** verwijdert alle keuzes uit het adminpaneel.

Aanpassen werkt alleen als maken voor hetzelfde bestandstype ook aanstaat. Zet je aanpassen uit, dan worden nieuwe
uploads van dat type niet meer bewaard en biedt de assistent aanpassen niet meer aan. Kopieën die er al zijn,
verdwijnen na de bewaartermijn.

### Optioneel of verplicht

- **Optioneel.** De assistent kiest een passend sjabloon. Kiest hij niets, dan geldt het standaardsjabloon als
  dat is aangewezen, en anders een neutrale opmaak. De gebruiker kan om een document zonder sjabloon vragen.
- **Verplicht.** Elk document wordt in een sjabloon gemaakt. Is er één actief sjabloon, dan wordt dat gebruikt.
  Zijn er meer en is er geen standaardsjabloon, dan moet de assistent kiezen of het de gebruiker vragen. Is er
  geen actief sjabloon, dan maakt de assistent geen document en meldt hij dat. De server dwingt dit af; het hangt
  niet af van de bereidheid van het taalmodel.

## Sjablonen beheren

Upload op het tabblad Word een `.docx` of `.dotx`, op het tabblad PowerPoint een `.pptx` of `.potx`, of op het
tabblad Excel een `.xlsx` of `.xltx`. Een
sjabloon bevat geen macro's en is maximaal 10 MB; per bestandstype kun je 25 sjablonen toevoegen. Per sjabloon stel
je in:

- **Naam.** Zo noemen de assistent en de gebruiker het sjabloon.
- **Beschrijving voor de assistent.** Waarvoor het sjabloon bedoeld is, bijvoorbeeld "voor memo's aan het college".
- **Actief.** Alleen actieve sjablonen kan de assistent gebruiken.
- **Standaardsjabloon.** Wordt gebruikt als de assistent of gebruiker geen sjabloon kiest. Er is er hooguit één.

Met **Voorbeeld downloaden** controleer je het resultaat voordat de assistent het sjabloon gebruikt.

### Wat een sjabloon niet mag bevatten

Een sjabloon komt in elk document dat ermee wordt gemaakt. Daarom weigert de upload alles wat code uitvoert of
iets van buiten het bestand ophaalt:

- macro's, ingesloten objecten en ActiveX-besturingselementen;
- gekoppelde (niet ingesloten) afbeeldingen, video's, gegevensverbindingen en koppelingen naar andere bestanden;
- in Word: veldcodes die inhoud ophalen of een programma starten, zoals `INCLUDEPICTURE`, `INCLUDETEXT`, `LINK` en
  `DDE`. Paginanummers, een datum en een inhoudsopgave mogen wel;
- in PowerPoint: acties in het diamodel die een programma of macro starten;
- in Excel: formules die gegevens van buiten de werkmap ophalen, zoals `WEBSERVICE`, `IMAGE`, een DDE-koppeling of
  een verwijzing naar een andere werkmap. Formules die binnen de werkmap rekenen mogen wel.

Een gewone hyperlink naar een website (`https://`) of e-mailadres mag blijven staan. De melding bij een geweigerd
sjabloon zegt wat je moet verwijderen. Krijg je de melding dat een onderdeel niet veilig kan worden gecontroleerd,
sla het sjabloon dan opnieuw op in Office en upload het nog eens.

### Aanduidingen in een Word-sjabloon

Zet in het sjabloon een aanduiding tussen dubbele accolades op de plek waar tekst moet komen. Dat mag ook in de
kop- of voettekst.

| Aanduiding | Wordt |
| --- | --- |
| `{{titel}}` | De titel van het document |
| `{{ondertitel}}` | De ondertitel, of leeg |
| `{{datum}}` | De datum van vandaag, voluit |
| `{{inhoud}}` | De tekst van het document |
| `{{ai_vermelding}}` | De zin dat het document met hulp van AI is opgesteld |
| Andere, zoals `{{afdeling}}` of `{{kenmerk}}` | Wat de assistent uit het gesprek haalt, of leeg |

Zonder `{{inhoud}}` komt de tekst onderaan het document. Zonder `{{titel}}` komt de titel boven de tekst. Koppen
krijgen de kopstijlen van het sjabloon (Kop 1 tot en met Kop 4), ook bij een Nederlandstalig sjabloon. Een document
zonder sjabloon krijgt een voettekst met de AI-vermelding; bij een sjabloon bepaal je dat zelf met
`{{ai_vermelding}}`.

### Een PowerPoint-sjabloon

Een PowerPoint-sjabloon levert het ontwerp: het diamodel met achtergrond, logo, kleuren en lettertypen. De assistent
gebruikt twee dia-indelingen uit het eerste diamodel:

- de indeling **Titeldia** voor de eerste dia;
- de indeling **Titel en object** voor alle andere dia's. Ontbreekt die, dan wordt de eerste indeling met een titel
  en een tekstvak gebruikt. Is er geen enkele, dan wordt het sjabloon geweigerd.

Titel en tekst komen in de tijdelijke aanduidingen van die indelingen en volgen dus de lettertypen, kleuren en
opsommingstekens van het sjabloon. Een tabel komt op de plek van het tekstvak en gebruikt de accentkleur van het
thema.

Tekst die op elke dia moet staan, zet je in het diamodel of in een dia-indeling, in een gewoon tekstvak. Daar kun je
dezelfde aanduidingen gebruiken: `{{titel}}`, `{{ondertitel}}`, `{{datum}}`, `{{ai_vermelding}}` en eigen velden
zoals `{{afdeling}}`. `{{inhoud}}` heeft in een presentatie geen functie. Staat `{{datum}}` in het diamodel, dan
wordt de datum niet nog eens op de titeldia gezet. Een presentatie zonder sjabloon heeft de AI-vermelding onderaan de
titeldia; bij een sjabloon bepaal je dat zelf met `{{ai_vermelding}}`.

### Een Excel-sjabloon

Een Excel-sjabloon levert het thema (kleuren en lettertypen) en de bestaande werkbladen, bijvoorbeeld een voorblad
met logo. Die werkbladen blijven vooraan staan; de werkbladen van de assistent komen erachter. De kopregels krijgen
de eerste accentkleur van het thema en de cellen het standaardlettertype van de werkmap. De opmaak van de bestaande
werkbladen verandert niet.

Op de bestaande werkbladen kun je dezelfde aanduidingen gebruiken: `{{titel}}`, `{{ondertitel}}`, `{{datum}}`,
`{{ai_vermelding}}` en eigen velden zoals `{{afdeling}}`. `{{inhoud}}` heeft in een werkmap geen functie. Een
aanduiding wordt alleen ingevuld in de tekst van een cel, niet in een formule. Heeft een
gegenereerd werkblad dezelfde naam als een bestaand werkblad, dan krijgt het een volgnummer.

## Techniek

- De orkestrator heeft de tools `govchat_word_document_tool`, `govchat_powerpoint_tool` en `govchat_excel_tool`.
  Die roepen de subworkflows [`govchat-office-word`](../agents/n8n/workflows/govchat-office-word.json),
  [`govchat-office-powerpoint`](../agents/n8n/workflows/govchat-office-powerpoint.json) en
  [`govchat-office-excel`](../agents/n8n/workflows/govchat-office-excel.json) aan, die het verzoek doorsturen naar
  `POST /api/office/tools/word`, `/powerpoint` of `/excel` op de overlay-admin, met het interne token
  (`CRAWLER_INTERNAL_TOKEN`). Dat verkeer loopt over het interne netwerk; de openbare proxy geeft op
  `/govchat-api/office/tools` een 404.
- De [generator](../scripts/orchestrator-office-workflow.js) maakt de subworkflows en de toolnodes. Draai
  `node scripts/orchestrator-office-workflow.js` na een wijziging; dat werkt alleen de Office-tools bij.
- Aanpassen loopt via dezelfde tools, met de acties `files` (de bestanden van de gebruiker), `inspect` (de opbouw
  van één bestand, met genummerde alinea's, dia's of cellen) en `edit` (een lijst bewerkingen). De server past de
  onderdelen van het bestand gericht aan en laat de rest byte voor byte staan. Het resultaat is een nieuw bestand.
- De node **Extract Document Context** in de orkestrator ([bron](../scripts/n8n-document-context.js)) stuurt een
  geüpload Office-bestand naar `POST /api/office/uploads/word`, `/powerpoint` of `/excel` op de overlay-admin, met
  het interne token. Dat gebeurt alleen bij een aanvraag van LibreChat met een vastgestelde gebruiker en alleen als
  aanpassen aanstaat. De openbare proxy geeft op `/govchat-api/office/uploads` een 404. Lukt het bewaren niet, dan
  leest de assistent het bestand gewoon en biedt hij aanpassen niet aan.
- De overlay-admin publiceert `office-config.json` met per bestandstype alleen de schakelaars voor maken en aanpassen. n8n leest
  dat bestand (`N8N_OFFICE_POLICY_FILE`) en biedt een tool alleen aan als hij aanstaat. Ontbreekt het bestand, dan wordt de
  tool niet aangeboden. De overlay-admin controleert de instelling opnieuw bij elke aanroep.
- De bestandskaart is CSS in [`overlay/src/launcher.css`](../overlay/src/launcher.css) op de link die de assistent
  in zijn antwoord zet. Het voorbeeldvenster staat in
  [`overlay/src/shared/file-preview.js`](../overlay/src/shared/file-preview.js) en luistert alleen naar een klik op
  die link. LibreChat zelf is niet aangepast. Zonder de overlay blijft het een gewone downloadlink.
- Bestanden staan in de datamap van de overlay-admin onder `office-files/<gebruiker>/`, sjablonen onder
  `office-templates/`. Neem `office-templates/` en `office-config.json` mee in de back-up.

## Ingebruikname

1. Bouw en herstart de overlay-admin: `make rebuild-admin`.
2. Hermaak n8n en de runners, zodat ze `N8N_OFFICE_POLICY_FILE` en de bijgewerkte toolpolicy krijgen.
3. Importeer de workflows `govchat-office-word`, `govchat-office-powerpoint`, `govchat-office-excel` en de
   bijgewerkte orkestrator. Op een bestaande installatie
   gebeurt dat niet vanzelf; zie [wijzigingen lokaal testen](../agents/CONTRIBUTING.md#wijzigingen-lokaal-testen).
   `make reload-workflows` importeert alle meegeleverde workflows opnieuw en overschrijft lokale aanpassingen.
4. Herlaad de chat in de browser, zodat de nieuwe overlay wordt geladen.
5. Test met "Maak een korte memo in Word over … en zet er Concept overheen", "Maak een PowerPoint van drie dia's over …" en "Zet deze cijfers
   in Excel met een totaalregel: …" en controleer de kaart, het voorbeeld en de download.
6. Test aanpassen: upload een eigen `.docx`, `.pptx` en `.xlsx` (zonder vertrouwelijke inhoud) en vraag om een
   kleine wijziging. Open het aangepaste bestand in Office en controleer dat de opmaak is behouden.

## Tests

`node --test tests/office/*.test.js` (met de afhankelijkheden van de overlay-admin geïnstalleerd). De tests bouwen
hun sjablonen zelf in het geheugen; er staan geen binaire bestanden of echte huisstijlen in de repository.
