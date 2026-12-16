# Rondleiding voor nieuwe gebruikers

Wie voor het eerst in de chat komt, krijgt een korte rondleiding. De belangrijkste knoppen worden één voor
één uitgelicht, met een korte uitleg ernaast. De rest van het scherm is dan gedimd. Aan het einde volgen
een paar controlevragen over werken met AI.

## Wat gebruikers zien

De rondleiding loopt langs deze onderdelen:

1. welkom
2. het invoerveld
3. bestanden toevoegen
4. inspreken met de microfoon
5. het model kiezen
6. een nieuw gesprek beginnen
7. eerdere gesprekken
8. de apps
9. de handleiding
10. het accountmenu

Een onderdeel dat een gebruiker niet ziet, valt weg. Staat de microfoon uit, of is de zijbalk op een telefoon
ingeklapt, dan slaat de rondleiding die stap over en klopt de telling ("Stap 3 van 8") nog steeds.

Gebruikers bedienen de rondleiding met **Volgende** en **Vorige**. **Overslaan**, het kruisje en de
Escape-toets sluiten haar op elk moment. De rondleiding werkt met het toetsenbord en met een schermlezer, in
het lichte en het donkere thema en op een telefoon. Tijdens de rondleiding kan de chat eronder niet per
ongeluk worden bediend.

De rondleiding verschijnt één keer vanzelf, ook op een ander apparaat of in een andere browser niet opnieuw.
Daarna start een gebruiker haar zo vaak als hij wil opnieuw, op drie plekken:

- het accountmenu (linksonder) → **Rondleiding**, onder **Instellingen**;
- de knop **Rondleiding** bovenaan de handleiding (niet in het smalle venster op een telefoon);
- de knop **Rondleiding starten** bij het onderwerp *Rondleiding opnieuw bekijken* in de handleiding.

Staat de rondleiding uit, dan verschijnt geen van deze knoppen. Afronden en overslaan tellen allebei als "gezien".

## Nieuwe functies en functies die aan of uit staan

De rondleiding onthoudt per gebruiker welke stappen hij heeft gehad, niet alleen dát hij haar heeft gehad.
Daardoor groeit ze mee:

- **Een functie staat uit, of iemand heeft haar niet.** De stap valt voor die gebruiker weg. Dat geldt ook als
  een functie alleen voor bepaalde groepen of personen aan staat: de rondleiding kijkt naar de knoppen die
  deze gebruiker werkelijk ziet.
- **Een functie gaat later aan voor iemand.** Bij het eerstvolgende bezoek ziet die gebruiker alleen de stap
  van die functie, met het label **Nieuw**. De rest van de rondleiding en de controlevragen komen niet terug.
- **Er komt in een nieuwe versie een stap bij.** Iedereen die de rondleiding al had en de nieuwe knop ziet,
  krijgt alleen die stap. Komen er meerdere stappen tegelijk bij, dan volgen ze in één korte rondleiding
  ("Nieuw · Stap 1 van 2").
- **Nieuwe gebruikers** krijgen altijd de hele rondleiding, met alle stappen die voor hen gelden.

Onderdelen die alleen door de schermindeling ontbreken (de zijbalk op een telefoon) tellen na de rondleiding
als gezien. Wie de rondleiding op een telefoon deed, krijgt ze op een computer dus niet apart alsnog.

De losse stappen met het label **Nieuw** verschijnen alleen in de stand `first-use`. In de stand `on-request`
start niets vanzelf; via het accountmenu ziet een gebruiker altijd de hele, actuele rondleiding.

De stap **Apps** legt de knop uit en noemt geen afzonderlijke apps. Welke apps iemand achter die knop ziet,
bepaalt de beheerder; de tekst van de stap blijft daardoor kloppen als apps per groep of gebruiker worden
afgeschermd.

Opent bij het eerste bezoek ook de handleiding vanzelf (zie [configureerbare handleiding](configurable-manual.md)),
dan gaat de rondleiding voor. De handleiding opent bij dat bezoek niet ook nog. Staat er al een ander venster
open, zoals de gebruiksvoorwaarden voor een nieuw account, dan wacht de rondleiding tot dat dicht is.

## Controlevragen over werken met AI

Na de laatste knop volgen vier meerkeuzevragen:

- hoe de assistent aan een antwoord komt (een taalmodel voorspelt tekst en zoekt niet in een databank met feiten);
- wat je doet met een stellig antwoord met een bron erbij (zelf controleren);
- hoe je omgaat met persoonsgegevens (de afspraken van de organisatie volgen en alleen delen wat nodig is);
- wie verantwoordelijk is voor een tekst die je verstuurt (jijzelf).

Heeft de beheerder links naar leeraanbod ingesteld, dan staan die op het slotscherm onder **Meer leren over AI**;
zie [Leeraanbod over AI](leeraanbod-ai.md).

Bij elk antwoord staat uitleg. Na een fout antwoord kiest de gebruiker opnieuw; verder gaan kan pas na het
goede antwoord. Overslaan blijft altijd mogelijk: de vragen zijn bedoeld om te leren, niet om de toegang tot
de chat af te sluiten. Het laatste scherm toont hoeveel vragen in één keer goed waren.

De standaardvragen zijn algemeen gehouden en verwijzen naar "de afspraken van je organisatie". Beheerders
kunnen de teksten en de vragen aanpassen aan hun eigen organisatie; zie [Teksten en vragen aanpassen](#teksten-en-vragen-aanpassen).

## Instellen

Er zijn twee instellingen. Voor allebei geldt: instelling in het adminpaneel → omgevingsvariabele → standaard.

| Instelling | Omgevingsvariabele | Waarden | Standaard |
|---|---|---|---|
| Rondleiding tonen | `GOVCHAT_TOUR_MODE` | `first-use`: vanzelf bij het eerste bezoek, daarna op verzoek. `on-request`: alleen via het accountmenu. `off`: geen rondleiding en geen keuze in het accountmenu. | `first-use` |
| Controlevragen | `GOVCHAT_TOUR_QUIZ` | `true` of `false` | `true` |

**Omgevingsvariabelen.** Zet de waarden in `.env`. Compose geeft ze door aan `govchat-overlay-admin`.
Hercreëer die container na een wijziging. Een lege waarde betekent de standaard. Een ongeldige waarde
(bijvoorbeeld `altijd`) wordt niet stil vervangen: het adminpaneel meldt een fout en de rondleiding blijft
uit tot de waarde is hersteld.

**Adminpaneel.** In **GovChat Admin → Dashboard → Rondleiding** kies je beide instellingen en klik je op
**Opslaan**. **Terug naar standaard** verwijdert de keuzes uit het adminpaneel; dan gelden weer de
omgevingsvariabelen of de standaard. De statusregel laat per instelling zien wat actief is en waar de waarde
vandaan komt. Een wijziging werkt zonder herstart; gebruikers zien haar na het herladen van de chatpagina.

Bij de eerste uitrol hebben ook bestaande gebruikers de rondleiding nog niet gezien. Met `first-use` krijgen
zij haar dus één keer bij hun eerstvolgende bezoek. Wil je dat niet, begin dan met `on-request`.

## Teksten en vragen aanpassen

In **GovChat Admin → Dashboard → Rondleiding → Teksten en controlevragen aanpassen** (pagina `tour-editor`)
pas je aan wat gebruikers lezen:

- per stap de titel en de uitleg;
- de zin op het welkomstscherm die de vragen aankondigt;
- de controlevragen: één tot acht vragen, elk met twee tot vier antwoorden, precies één goed antwoord en uitleg
  bij elk antwoord. Je kunt vragen toevoegen, verwijderen en van volgorde wisselen;
- het slotscherm.

Zo kun je verwijzen naar de eigen AI-richtlijn of het privacycontact van je organisatie. Schrijf gewone tekst
zonder opmaak; `{{APP_NAME}}` wordt vervangen door de naam van de installatie. Welk onderdeel een stap aanwijst
en de volgorde van de stappen liggen vast.

**Opslaan** vervangt alle teksten in één keer. Het paneel weigert een onvolledige set, bijvoorbeeld een lege
titel of een vraag zonder goed antwoord, en zegt wat er ontbreekt. **Standaardteksten terugzetten** verwijdert
de eigen teksten; dan gelden weer de teksten van GovChat. Gebruikers zien een wijziging na het herladen van de
chatpagina. De kaart op het dashboard laat zien of eigen teksten of de standaardteksten actief zijn.

De teksten hebben geen omgevingsvariabele: ze zijn te lang en te gestructureerd voor `.env`. De standaard is
de set die GovChat meelevert; het adminpaneel gaat voor.

Schrijf in de teksten geen vertrouwelijke informatie: ze staan in een publiek leesbaar bestand van de installatie.

## Privacy

- De adminservice bewaart per gebruiker welke stappen hij heeft gehad, in
  `overlay/data/private/tour-progress.json`. Per gebruiker staat daar een hash van het gebruikers-ID van
  LibreChat, de namen van de stappen (zoals `invoer` en `apps`) en de datum van de laatste wijziging. Er staat
  geen naam, e-mailadres of gebruikers-ID in.
- De browser houdt een kopie bij (`localStorage`), onder een sleutel die een hash is van het adres van de
  installatie en het gebruikers-ID. Is de server even niet bereikbaar, dan werkt de rondleiding daarmee
  verder en geeft de browser het later alsnog door.
- De antwoorden op de controlevragen en de score worden niet bewaard en niet verstuurd. Het adminpaneel toont
  niet wie de rondleiding heeft gevolgd.
- Voortgang groeit alleen. Een gebruiker kan via de chat niets wissen of terugzetten, en kan alleen zijn
  eigen voortgang lezen en aanvullen: de server haalt de gebruiker uit de inlogsessie van LibreChat.
- Wil je dat iedereen de rondleiding opnieuw krijgt, verwijder dan `tour-progress.json` en herstart
  `govchat-overlay-admin`. Gebruikers moeten dan ook hun browsergegevens wissen, of je wacht tot ze een andere
  browser gebruiken; de kopie in de browser telt namelijk mee. Neem het bestand mee in je bewaartermijnen: van
  een verwijderd account blijft alleen de hash met de stappen achter.
- Kunnen server én browser niets onthouden, dan start de rondleiding niet vanzelf. Starten via het accountmenu
  blijft werken.

## Techniek

- Het adminpaneel bewaart de keuzes privé in `overlay/data/private/tour.json` en publiceert alleen de
  geldende waarden en hun herkomst naar `overlay/publish/tour.json`. De chat leest dat bestand als
  `/govchat-overlay/tour.json`.
- Eigen teksten staan privé in `overlay/data/private/tour-content.json` en worden als `content` in hetzelfde
  publieke bestand gepubliceerd. De chat gebruikt ze alleen als de set volledig en geldig is, en toont ze altijd
  als tekst, nooit als HTML. De standaardteksten staan op twee plekken die een test gelijk houdt:
  [`overlay/src/shared/tour-content.js`](../overlay/src/shared/tour-content.js) voor de chat en
  [`tour-content-default.json`](../services/admin-overlay/admin/lib/tour-content-default.json) voor het adminpaneel.
- Draait het adminpaneel niet, of is het gepubliceerde bestand ongeldig, dan is er geen rondleiding.
- De chat leest en schrijft de voortgang via `GET` en `POST /govchat-api/tour-progress`. Die route vraagt een
  ingelogde LibreChat-gebruiker, weigert verzoeken van een andere site en neemt alleen `done: true` en een
  lijst met stapnamen aan.
- De rondleiding is onderdeel van de overlay ([`overlay/src/shared/tour.js`](../overlay/src/shared/tour.js))
  en wijzigt LibreChat niet. Ze herkent de knoppen aan vaste kenmerken van LibreChat, zoals
  `data-testid="model-selector-button"`. Controleer bij een LibreChat-upgrade of alle stappen nog verschijnen;
  een knop die niet meer wordt gevonden, valt stil weg uit de rondleiding.
- De keuze **Rondleiding** wordt aan het accountmenu van LibreChat toegevoegd, onder **Instellingen**. De
  rondleiding vindt dat menu via de keuze Instellingen (`data-testid="nav-settings"`), zodat dit werkt in
  LibreChat v0.8.8 en v0.8.9. In v0.8.9 heeft het accountmenu geen eigen klasse meer; daardoor ontbrak de
  keuze daar eerst.
- De handleiding start de rondleiding met het signaal `govchat:tour-start` en ziet aan het kenmerk
  `data-gc-tour` op de pagina of de rondleiding voor deze gebruiker beschikbaar is.
- In v0.8.9 is de invoerbalk vernieuwd. De stappen herkennen daar de plusknop
  (`data-testid="composer-palette-button"`) en de microfoonknop (aan zijn label).

## Een stap toevoegen (voor ontwikkelaars)

Voeg de stap toe aan `TOUR_STEPS` in [`overlay/src/shared/tour-content.js`](../overlay/src/shared/tour-content.js),
op de plek waar hij in de rondleiding hoort:

- `id`: een nieuwe naam in kleine letters, cijfers en streepjes. Verander een bestaand `id` nooit; daaraan
  herkent de rondleiding wat iemand al heeft gezien.
- `targets`: selectors van de knop, in volgorde van voorkeur. Hoort de stap bij een functie die uit kan staan
  of die niet iedereen heeft, dan is dit genoeg: zonder zichtbare knop is er geen stap.
- `layout: true`: alleen voor vaste onderdelen die door de schermindeling kunnen ontbreken.
- `title` en `text`: korte, gewone zinnen.

Verhoog daarna het versienummer achter `tour.js` en `tour-content.js` in de import-regels, zodat browsers de
nieuwe versie ophalen. Wie de rondleiding al had, krijgt bij het volgende bezoek alleen de nieuwe stap.

Heeft een beheerder eigen teksten opgeslagen, dan krijgt de nieuwe stap de standaardtekst uit dit bestand tot
de beheerder hem aanpast; de andere eigen teksten blijven gelden. Voeg het `id` met een label ook toe aan
`STEP_LABELS` in `services/admin-overlay/admin/lib/tour-content.js` en de standaardtekst aan
`tour-content-default.json`, zodat de stap in het beheerpaneel te bewerken is.

## Tests

- [`tests/tour-progress.test.js`](../tests/tour-progress.test.js): de opslag per gebruiker (groeit alleen,
  geen gebruikers-ID in het bestand, beschadigde opslag) en de route (inloggen vereist, eigen voortgang,
  cross-site-bescherming).

- [`tests/tour-settings.test.js`](../tests/tour-settings.test.js): voorrang en reset, validatie, het publieke
  bestand en de adminroutes (sessie, cross-site-bescherming, alleen de twee instellingen), en hetzelfde voor
  eigen teksten en vragen.
- [`tests/overlay/tour.test.js`](../tests/overlay/tour.test.js): de stappen en vragen (precies één goed
  antwoord, uitleg bij elk antwoord), wanneer de rondleiding vanzelf start, welke stappen nieuw zijn voor iemand, de
  plaatsing van het uitlegvenster, dat chat en adminpaneel dezelfde standaardteksten hebben en dat ongeldige eigen
  teksten worden genegeerd.
- [`tests/overlay/tour-browser.cjs`](../tests/overlay/tour-browser.cjs): de rondleiding in een browser op een
  nagebootste chatpagina. Draai dit met `node tests/overlay/tour-browser.cjs`; het vraagt Playwright met
  Chromium en zit daarom niet in de regressiesuite.
