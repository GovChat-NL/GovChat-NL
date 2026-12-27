# Apps in het menu en op het startscherm

Gebruikers openen de apps van GovChat-NL op twee plekken: via het app-menu in de chat en via het startscherm op `/start/`. Beide lezen dezelfde lijst met apps. Dit document legt uit waar die lijst vandaan komt, hoe je haar aanpast en wat er bij een herstart of een nieuwe versie mee gebeurt.

## Waar de lijst staat

De standaardlijst staat in [`overlay/defaults/apps.json`](../overlay/defaults/apps.json). Per app staan daar de naam, het icoon, de beschrijving, het adres en de manier van openen. Onder `landing` staan de titel en ondertitel van het startscherm en de apps die daar als tegel verschijnen, in die volgorde. Staat `landing.enabled` op `false` of is de lijst met tegels leeg, dan gaan gebruikers na het inloggen direct naar de chat.

Het startscherm staat standaard aan. Ontbreekt `landing` in de lijst, bijvoorbeeld omdat een oudere standaardmap is gekoppeld of omdat het blok Apps is opgeslagen voordat het startscherm bestond, dan vult de adminservice het bij de start aan: met het startscherm uit de standaardlijst, of anders met de titel `Waarmee kan ik je helpen?` en de Versimpelaar, het Beleidskompas, de Transcriptie en de Vertaler als tegels, voor zover die apps in de lijst staan. De rest van een opgeslagen lijst blijft zoals hij is. Een startscherm dat een beheerder heeft opgeslagen, ook een uitgezet startscherm, verandert niet. Wil je het startscherm niet, zet dan `GOVCHAT_START_ENABLED=false` of zet het uit in het beheerpaneel.

De adminservice (`govchat-overlay-admin`) publiceert de lijst voor de browser. Zonder die service is er geen app-menu en geen startscherm.

## Aanpassen in GovChat Admin

Open **GovChat Admin → Apps**. Daar pas je namen, beschrijvingen, iconen en de volgorde aan, zet je het app-menu uit of haal je een app weg. Kies **Opslaan**. Gebruikers zien de wijziging nadat ze de pagina opnieuw laden.

## Wat gebruikers op het startscherm zien

Het startscherm is de plek waar een gebruiker direct kan beginnen. Van boven naar beneden staat er:

- **Je account rechtsboven.** De profielfoto van de gebruiker (of zijn initialen) opent een menu met zijn naam en e-mailadres, **Instellingen** (het thema: zoals de computer, licht of donker; dat geldt ook in de chat en de apps), de handleiding, **Naar de chat** en **Uitloggen**. Andere instellingen, zoals taal en spraak, staan in de chat zelf.
- **Het logo en een begroeting.** Bovenaan staat het logo van de installatie als app-icoon. Het is hetzelfde logo als in de chat en volgt `BRANDING_MODE`: het GovChat-NL-logo, je eigen logo uit `custom-branding/` of dat van LibreChat. Laadt het logo niet, dan begint de pagina met de begroeting. Daaronder staat "Goedemorgen", "Goedemiddag" of "Goedenavond", volgens de klok van de gebruiker, met de voornaam uit zijn account. Het startscherm vraagt die naam op met de sessie van de gebruiker zelf en slaat hem niet op. Is er geen naam, of is de naam een e-mailadres, dan staat er alleen de groet. De begroeting kun je uitzetten.
- **Een vraagveld.** Wat de gebruiker typt, opent als eerste bericht in een nieuwe chat. Enter verstuurt, Shift+Enter begint een nieuwe regel. Met de toets `/` springt de cursor naar het vraagveld. Een bestand toevoegen kan hier niet; dat doet de gebruiker in de chat zelf.
- **Voorbeeldvragen** (standaard geen). Een klik zet het voorbeeld in het vraagveld, zodat de gebruiker het zelf afmaakt en verstuurt.
- **De apps**, als tegels met een icoon, de naam en de beschrijving. De chat staat standaard niet als tegel tussen de apps, omdat het vraagveld al naar de chat gaat; een beheerder kan de tegel aanzetten. Het raster groeit mee met het aantal apps. Bij negen of meer apps zie je eerst twee rijen (op een breed scherm tien apps, op een telefoon acht) en de knop **Alle apps tonen**. Op een breed scherm staan ze naast elkaar, met hooguit drie regels beschrijving; houd beschrijvingen daarom kort. Op een telefoon staan ze als iconen met de naam eronder, vier op een rij, zoals op het beginscherm van een telefoon; de beschrijving is daar alleen voor schermlezers. De apps die met GovChat-NL meekomen hebben een eigen getekend icoon in de huisstijl, dat er op elke computer hetzelfde uitziet. Kies je in het beheerpaneel een ander icoon voor zo'n app, of voeg je een eigen app toe, dan toont het startscherm dat emoji-icoon.
- **Begin met een document** (standaard uit). De gebruiker kiest een bestand of sleept het naar de pagina (PDF, Word, TXT of RTF) en kiest daarna wat hij ermee wil doen: er een vraag over stellen in de chat, het versimpelen of het vertalen. De Versimpelaar of de Vertaler leest de tekst uit het bestand; daarna opent de gekozen app met die tekst erin. Er wordt nog niets verstuurd of verwerkt: de gebruiker controleert de tekst en start zelf. Kiest hij voor de chat, dan staat de tekst in het chatvak met ruimte voor zijn vraag, en wordt de uitgelezen tekst direct weer bij de app verwijderd. Kiest hij voor de Versimpelaar of de Vertaler, dan blijft de upload daar staan zoals bij een upload in de app zelf (24 uur, zichtbaar onder Uploads). Alleen de apps die je aanbiedt verschijnen als keuze. Zonder Versimpelaar en Vertaler kan niets het bestand uitlezen en blijft het blok weg. De grenzen voor bestandsgrootte en tekstlengte zijn die van de app die het bestand uitleest.
- **Je opgeslagen opdrachten** (standaard uit). Hooguit zes prompts uit de promptbibliotheek van de gebruiker: eerst de eigen prompts, dan de prompts die met iedereen zijn gedeeld, de meest gebruikte voorop. Een klik zet de prompt in het vraagveld. Staat er een variabele in, zoals `{{onderwerp}}`, dan is die geselecteerd zodat de gebruiker er direct overheen typt. Het blok verschijnt alleen als de gebruiker prompts heeft.
- **Onderwerpen die je volgt** (standaard uit). De gebruiker houdt zelf een lijst bij van hooguit acht onderwerpen, zoals "woningbouw" of "stikstof". Een klik op een onderwerp opent een nieuwe chat met de vraag wat er nieuw is over dat onderwerp; de assistent zoekt dat uit met de hulpmiddelen die hij heeft, zoals het nieuws en de raadsstukken. De lijst staat alleen in de browser van de gebruiker (`localStorage`), niet op de server: op een ander apparaat of in een andere browser begint de gebruiker met een lege lijst. Er komen geen meldingen en het startscherm haalt zelf niets op; er gebeurt pas iets als de gebruiker klikt. De vraag staat, net als bij het vraagveld, in het adres van de nieuwe chat. Het blok verschijnt alleen als je de chat aanbiedt.
- **Actielijsten uit je vergaderingen** (standaard uit). De drie nieuwste eigen sessies uit Transcriptie waarvan een actielijst is gemaakt. Een klik opent de sessie direct op het tabblad Actielijst. Het startscherm toont alleen de titel van de sessie en de dag; de acties zelf, en de namen die erin staan, blijven in Transcriptie. Het blok houdt niet bij welke acties af zijn. Sessies die met de gebruiker zijn gedeeld tellen niet mee. Het blok verschijnt alleen als je Transcriptie aanbiedt en de gebruiker zo'n actielijst heeft.
- **Wat is er nieuw**. Een regel die een venster opent met een overzicht van de veranderingen, zoals het "Wat is er nieuw"-scherm van een telefoon: per verandering een pictogram, een titel, een korte uitleg en één manier om het te proberen. Het zijn dezelfde items en teksten als "Wat is er nieuw" in de [rondleiding](rondleiding.md), en alleen voor functies die voor deze gebruiker aan staan. Wat de gebruiker nog niet in de rondleiding zag, staat bovenaan onder *Nieuw voor jou*, de rest onder *Eerder verschenen*; onder de titel van het startscherm verschijnt dan een kleine knop die hetzelfde venster opent. Op een telefoon schuift het venster van onderen in beeld. Het startscherm leest alleen wat de gebruiker al zag en verandert dat niet. Het blok volgt de schakelaar van de rondleiding (`GOVCHAT_TOUR_WHATS_NEW` of het dashboard); er is geen aparte schakelaar voor het startscherm. Teksten pas je aan op de pagina Rondleiding.

Wie het startscherm voor het eerst opent, krijgt er een korte [rondleiding](rondleiding.md#startscherm-en-apps). Die eindigt met de vraag voor welke apps de gebruiker ook een rondleiding wil; de chat hoort er altijd bij. De apps met een eigen scherm hebben elk een eigen korte rondleiding. Alle rondleidingen volgen dezelfde instelling (`GOVCHAT_TOUR_MODE` of het dashboard), en hun teksten pas je aan op de pagina Rondleiding.
- **Wat de assistent kan** (ingeklapt, standaard aan). De hulpmiddelen van de assistent die op deze installatie aan staan, zoals wetten opzoeken, grafieken, procesdiagrammen, nieuws en Word-, PowerPoint- en Excel-bestanden. Bij elk hulpmiddel staat een voorbeeldvraag die met één klik in het vraagveld komt; de gebruiker verstuurt hem zelf. Welke hulpmiddelen aan staan, bepaal je bij de orkestrator en bij Office-documenten; het startscherm toont alleen wat aan staat.
- **Verder waar je was.** De vijf nieuwste eigen items van de gebruiker uit de chat, de Versimpelaar, de Vertaler en de Transcriptie. Een klik opent het item. Het blok verschijnt alleen als de gebruiker al iets heeft gemaakt, en alleen voor apps die in de lijst staan.

De vraag gaat via het adres naar de chat (`/c/new?prompt=…&submit=true`). Dat heeft twee gevolgen. Een tekst die niet in een adres past (ongeveer 6000 tekens na codering) wordt niet verstuurd; de gebruiker krijgt de melding dat hij de tekst in de chat moet plakken. En de vraag kan in de toegangslog van de proxy terechtkomen, net als elk ander adres. Houd daar rekening mee in je logbeleid, of zet het vraagveld uit. Staat in `librechat.yaml` `interface.autoSubmitFromUrl` op `false`, dan wordt de vraag wel ingevuld maar niet automatisch verstuurd. De `librechat.yaml` van GovChat-NL zet die instelling uitdrukkelijk op `true`, omdat LibreChat hem vanaf 0.9.0 standaard uit heeft staan.

Gebruikers maken en delen prompts in de chat, in het zijpaneel onder Prompts. Wil je als beheerder een vaste set aanreiken, maak die prompts dan daar en deel ze met iedereen. Het startscherm leest alleen; het wijzigt niets in de promptbibliotheek.

Het blok "Verder waar je was" vraagt de gegevens op met de sessie van de gebruiker zelf, bij dezelfde diensten die ook de geschiedenis in de apps tonen. Er wordt niets extra opgeslagen en niemand anders ziet de lijst.

## Het startscherm instellen

Op dezelfde pagina staat het blok **Startscherm**. Daar bepaal je:

- of gebruikers na het inloggen het startscherm zien of direct naar de chat gaan;
- of de gebruiker boven de titel wordt begroet met zijn voornaam;
- of het blok "Wat de assistent kan" wordt getoond;
- de titel en de ondertitel (hooguit 80 en 160 tekens);
- of het vraagveld wordt getoond, en welke voorbeeldvragen eronder staan (één per regel, hooguit zes van elk hooguit 80 tekens);
- of het blok "Je opgeslagen opdrachten" wordt getoond (alleen met het vraagveld aan);
- of het blok "Begin met een document" wordt getoond;
- of het blok "Onderwerpen die je volgt" wordt getoond, en welke vraag de chat bij een onderwerp krijgt (met `{onderwerp}` op de plek van het onderwerp);
- of het blok "Actielijsten uit je vergaderingen" wordt getoond;
- of het blok "Verder waar je was" wordt getoond;
- welke apps een tegel krijgen en in welke volgorde. Vink een app aan en verplaats hem met de pijltjes.

Alleen apps die als eigen pagina openen kunnen een tegel zijn. De tekst op een tegel is de naam en de beschrijving van de app. Zonder vraagveld toont het startscherm alleen de tegels, in groot formaat. Kies **Opslaan** om de wijziging door te voeren.

Wil je de standaard voor een installatie vastleggen zonder het beheerpaneel, gebruik dan deze variabelen in `.env`. Ze gelden zolang er in het beheerpaneel nog geen startscherm is opgeslagen. Daarna wint wat in het beheerpaneel staat.

| Variabele | Betekenis | Standaard |
|---|---|---|
| `GOVCHAT_START_ENABLED` | `true` of `false`: startscherm tonen na het inloggen | leeg (aan, ook als de lijst geen `landing` heeft) |
| `GOVCHAT_START_TITLE` | Titel van het startscherm | leeg (`Waarmee kan ik je helpen?`) |
| `GOVCHAT_START_SUBTITLE` | Ondertitel | leeg (geen ondertitel) |
| `GOVCHAT_START_GREETING_ENABLED` | `true` of `false`: begroeting met de voornaam boven de titel | leeg (aan) |
| `GOVCHAT_START_TOOLS_ENABLED` | `true` of `false`: blok "Wat de assistent kan" tonen | leeg (aan) |
| `GOVCHAT_START_PROMPT_ENABLED` | `true` of `false`: vraagveld tonen | leeg (aan) |
| `GOVCHAT_START_SUGGESTIONS` | Voorbeeldvragen, gescheiden door een verticale streep, bijvoorbeeld `Schrijf een e-mail over\|Vat deze tekst samen:` | leeg (geen voorbeeldvragen) |
| `GOVCHAT_START_SAVED_PROMPTS_ENABLED` | `true` of `false`: blok "Je opgeslagen opdrachten" tonen | leeg (uit) |
| `GOVCHAT_START_DOCUMENTS_ENABLED` | `true` of `false`: blok "Begin met een document" tonen | leeg (uit) |
| `GOVCHAT_START_TOPICS_ENABLED` | `true` of `false`: blok "Onderwerpen die je volgt" tonen | leeg (uit) |
| `GOVCHAT_START_TOPICS_PROMPT` | De vraag die de chat bij een onderwerp krijgt, met `{onderwerp}` op de plek van het onderwerp, hooguit 300 tekens | leeg (`Wat is er de afgelopen weken nieuw over {onderwerp}? Zoek in het nieuws en in de raadsstukken en noem je bronnen.`) |
| `GOVCHAT_START_ACTION_LISTS_ENABLED` | `true` of `false`: blok "Actielijsten uit je vergaderingen" tonen | leeg (uit) |
| `GOVCHAT_START_RECENT_ENABLED` | `true` of `false`: blok "Verder waar je was" tonen | leeg (aan) |

Een andere waarde dan `true` of `false` bij de schakelaars wordt genegeerd. Na een wijziging in `.env` moet `govchat-overlay-admin` opnieuw worden aangemaakt (`docker compose up -d govchat-overlay-admin`); alleen herstarten leest `.env` niet opnieuw.

Had je het startscherm al opgeslagen voordat het vraagveld bestond, dan staan het vraagveld en "Verder waar je was" na de update aan, zonder voorbeeldvragen. Pas dat aan in het beheerpaneel als je het anders wilt.

## Het app-menu

De knop met de negen blokjes rechtsboven in de chat en in de apps opent het app-menu: een klein paneel met een tegel per app. De app waarin de gebruiker zit, is gemarkeerd. De regel onder de tegels toont de beschrijving van de app onder de muisaanwijzer of de toetsenbordfocus.

Het menu is ook met het toetsenbord te bedienen. Ctrl+K (op een Mac Cmd+K) opent en sluit het. Met de pijltjestoetsen, Home en End loop je door de apps, een letter springt naar de volgende app die met die letter begint, Enter opent de app en Escape sluit het menu.

## Wat er bij een herstart gebeurt

- **Je hebt nooit iets opgeslagen.** De adminservice neemt bij elke start de standaardlijst van de geïnstalleerde versie over. Verbeteringen in de standaardlijst komen zo vanzelf mee.
- **Je hebt de lijst opgeslagen.** Jouw lijst blijft bewaard, ook na een herstart of een update. Voegt een nieuwe versie een app toe die bij jouw laatste keer opslaan nog niet bestond, dan komt die er één keer achteraan bij. Een app die je zelf hebt weggehaald, komt niet terug.
- **Je opgeslagen lijst is onleesbaar geworden.** De adminservice valt terug op de standaardlijst.

Bij de start meldt de adminservice in zijn log wat er is gebeurd: `apps.json: defaults` (standaardlijst overgenomen), `kept` (jouw lijst behouden) of `merged` (nieuwe apps toegevoegd aan jouw lijst).

Tot en met de vorige versie overschreef elke herstart de opgeslagen lijst met de standaard. Heb je eerder wijzigingen gemaakt die verdwenen zijn, voer ze dan na deze update opnieuw in en sla ze op.

## Terug naar de standaard

Kies onderaan de pagina **Standaard herstellen** en bevestig. De lijst wordt direct de standaardlijst van de geïnstalleerde versie, en volgt die weer bij elke start totdat je opnieuw opslaat.

## Opslag

| Bestand in de datamap van de adminservice | Inhoud |
|---|---|
| `apps.json` | De lijst die gebruikers zien. Deze wordt ook gepubliceerd voor de browser. |
| `apps-customized.json` | Onthoudt dat de lijst is opgeslagen en welke apps toen bekend waren. Dit bestand wordt niet gepubliceerd. |
