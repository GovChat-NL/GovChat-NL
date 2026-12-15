# Office-documenten laten maken

De assistent kan op verzoek van een gebruiker een **Word-document** (.docx) maken. Het document verschijnt in het
gesprek als bestandskaart. De gebruiker kan de inhoud daar bekijken en het bestand downloaden. Beheerders kunnen
eigen sjablonen in de huisstijl toevoegen en bepalen of een sjabloon optioneel of verplicht is.

PowerPoint en Excel volgen later en gebruiken dezelfde opzet: dezelfde beheerpagina, dezelfde sjabloonregel en
dezelfde manier van opslaan en downloaden.

## Wat de gebruiker ziet

1. De gebruiker vraagt uitdrukkelijk om een Word-document, bijvoorbeeld "maak hier een memo in Word van".
2. De assistent schrijft de tekst en laat de server het bestand bouwen.
3. In het antwoord staat een bestandskaart met Word-icoon en bestandsnaam. Een klik opent een voorbeeld van de
   inhoud over de chat heen, met een knop **Downloaden**.

Het voorbeeld toont de inhoud: koppen, lijsten en tabellen. De koptekst, het logo en de stijlen van een sjabloon
zie je in het bestand zelf, in Word. Dat staat ook boven het voorbeeld.

Een gebruiker kan in de chat zelf een sjabloon bij naam noemen ("gebruik het sjabloon Memo").

## Veiligheid en privacy

- **De assistent levert alleen tekst aan.** De server zet die tekst om naar echte Word-onderdelen (koppen,
  alinea's, lijsten, tabellen). Er komen geen macro's, scripts, veldcodes of ingesloten objecten in het bestand.
  Links mogen alleen naar `https://`, `http://` of `mailto:` wijzen; andere doelen blijven gewone tekst.
- **Sjablonen worden bij het uploaden gecontroleerd.** Een sjabloon met macro's, ingesloten objecten,
  ActiveX-besturingselementen of verwijzingen naar bestanden of servers buiten het document wordt geweigerd, met een
  melding die zegt wat er mis is. De verwijzing naar het sjabloon op de computer van de maker en de naam van de
  auteur worden verwijderd. Een `.dotx` wordt omgezet naar een gewoon document.
- **Alleen de aanvrager kan het bestand openen.** De gebruiker wordt vastgesteld aan de hand van het
  aangemelde gesprek, nooit aan de hand van wat het taalmodel invult. De download controleert de aanmelding bij
  LibreChat. Een andere gebruiker, een beheerder of een niet-aangemelde bezoeker krijgt dezelfde melding als bij
  een bestand dat niet bestaat.
- **Bestanden worden tijdelijk bewaard.** Na de bewaartermijn (standaard 24 uur) wordt het bestand verwijderd en
  werkt de kaart in het gesprek niet meer. Per gebruiker worden maximaal 50 bestanden bewaard en er kunnen per
  gebruiker maximaal 30 documenten per uur worden gemaakt.
- **Er wordt geen documentinhoud gelogd.** De n8n-subworkflow bewaart geen uitvoeringsgegevens.
- De sjabloonnaam en -beschrijving gaan als gegevens naar het taalmodel. Zet daar geen vertrouwelijke informatie in.

## Instellingen

Voorrang: instelling in het adminpaneel → omgevingsvariabele → standaardwaarde. Een ongeldige waarde in een
omgevingsvariabele wordt niet stilzwijgend vervangen; de beheerpagina meldt dan een fout.

| Instelling | Omgevingsvariabele | Standaard | In het adminpaneel |
| --- | --- | --- | --- |
| Word-documenten maken aan of uit | `GOVCHAT_OFFICE_WORD_ENABLED` (`true` of `false`) | `true` | De assistent mag Word-documenten maken |
| Sjabloon optioneel of verplicht | `GOVCHAT_OFFICE_WORD_TEMPLATE_MODE` (`optional` of `required`) | `optional` | Gebruik van sjablonen |
| Bewaartermijn van gemaakte bestanden in uren | `GOVCHAT_OFFICE_FILE_TTL_HOURS` (1 tot 720) | `24` | Bestanden bewaren (uren) |

De omgevingsvariabelen staan op de service **govchat-overlay-admin**. In het adminpaneel: **GovChat Admin →
Office-documenten**. Bij elke instelling staat waar de waarde vandaan komt: ingesteld in beheer, uit de
serverinstellingen of standaard. **Terug naar serverinstellingen** verwijdert alle keuzes uit het adminpaneel.

### Optioneel of verplicht

- **Optioneel.** De assistent kiest een passend sjabloon. Kiest hij niets, dan geldt het standaardsjabloon als
  dat is aangewezen, en anders een neutrale opmaak. De gebruiker kan om een document zonder sjabloon vragen.
- **Verplicht.** Elk document wordt in een sjabloon gemaakt. Is er één actief sjabloon, dan wordt dat gebruikt.
  Zijn er meer en is er geen standaardsjabloon, dan moet de assistent kiezen of het de gebruiker vragen. Is er
  geen actief sjabloon, dan maakt de assistent geen document en meldt hij dat. De server dwingt dit af; het hangt
  niet af van de bereidheid van het taalmodel.

## Sjablonen beheren

Upload op de beheerpagina een `.docx` of `.dotx` zonder macro's, maximaal 10 MB en maximaal 25 sjablonen. Per
sjabloon stel je in:

- **Naam.** Zo noemen de assistent en de gebruiker het sjabloon.
- **Beschrijving voor de assistent.** Waarvoor het sjabloon bedoeld is, bijvoorbeeld "voor memo's aan het college".
- **Actief.** Alleen actieve sjablonen kan de assistent gebruiken.
- **Standaardsjabloon.** Wordt gebruikt als de assistent of gebruiker geen sjabloon kiest. Er is er hooguit één.

Met **Voorbeeld downloaden** controleer je het resultaat voordat de assistent het sjabloon gebruikt.

### Aanduidingen in een sjabloon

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

## Techniek

- De orkestrator heeft de tool `govchat_word_document_tool`. Die roept de subworkflow
  [`govchat-office-word`](../agents/n8n/workflows/govchat-office-word.json) aan, die het verzoek doorstuurt naar
  `POST /api/office/tools/word` op de overlay-admin, met het interne token (`CRAWLER_INTERNAL_TOKEN`).
- De [generator](../scripts/orchestrator-office-workflow.js) maakt de subworkflow en de toolnode. Draai
  `node scripts/orchestrator-office-workflow.js` na een wijziging; dat werkt alleen de Office-tools bij.
- De overlay-admin publiceert `office-config.json` met alleen de schakelaar aan of uit. n8n leest dat bestand
  (`N8N_OFFICE_POLICY_FILE`) en biedt de tool alleen aan als hij aanstaat. Ontbreekt het bestand, dan wordt de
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
3. Importeer de workflows `govchat-office-word` en de bijgewerkte orkestrator. Op een bestaande installatie
   gebeurt dat niet vanzelf; zie [wijzigingen lokaal testen](../agents/CONTRIBUTING.md#wijzigingen-lokaal-testen).
   `make reload-workflows` importeert alle meegeleverde workflows opnieuw en overschrijft lokale aanpassingen.
4. Herlaad de chat in de browser, zodat de nieuwe overlay wordt geladen.
5. Test met "Maak een korte memo in Word over …" en controleer de kaart, het voorbeeld en de download.

## Tests

`node --test tests/office/*.test.js` (met de afhankelijkheden van de overlay-admin geïnstalleerd). De tests bouwen
hun sjablonen zelf in het geheugen; er staan geen binaire bestanden of echte huisstijlen in de repository.
