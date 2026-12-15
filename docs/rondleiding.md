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

De rondleiding verschijnt één keer vanzelf. Daarna start een gebruiker haar opnieuw via het accountmenu
(linksonder) → **Rondleiding**. Afronden en overslaan tellen allebei als "gezien".

Opent bij het eerste bezoek ook de handleiding vanzelf (zie [configureerbare handleiding](configurable-manual.md)),
dan gaat de rondleiding voor. De handleiding opent bij dat bezoek niet ook nog. Staat er al een ander venster
open, zoals de gebruiksvoorwaarden voor een nieuw account, dan wacht de rondleiding tot dat dicht is.

## Controlevragen over werken met AI

Na de laatste knop volgen vier meerkeuzevragen:

- hoe de assistent aan een antwoord komt (een taalmodel voorspelt tekst en zoekt niet in een databank met feiten);
- wat je doet met een stellig antwoord met een bron erbij (zelf controleren);
- hoe je omgaat met persoonsgegevens (de afspraken van de organisatie volgen en alleen delen wat nodig is);
- wie verantwoordelijk is voor een tekst die je verstuurt (jijzelf).

Bij elk antwoord staat uitleg. Na een fout antwoord kiest de gebruiker opnieuw; verder gaan kan pas na het
goede antwoord. Overslaan blijft altijd mogelijk: de vragen zijn bedoeld om te leren, niet om de toegang tot
de chat af te sluiten. Het laatste scherm toont hoeveel vragen in één keer goed waren.

De vragen zijn algemeen gehouden en verwijzen naar "de afspraken van je organisatie". De teksten van de
stappen en de vragen staan in [`overlay/src/shared/tour-content.js`](../overlay/src/shared/tour-content.js).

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

## Privacy

- Of iemand de rondleiding heeft gehad, staat alleen in de browser van die gebruiker (`localStorage`). De
  sleutel is een hash van het adres van de installatie en het gebruikers-ID; er staat geen naam of e-mailadres in.
  In een andere browser of na het wissen van de browsergegevens verschijnt de rondleiding dus opnieuw.
- De antwoorden op de controlevragen en de score worden niet bewaard en niet verstuurd. Beheerders kunnen
  niet zien wie de rondleiding heeft gevolgd of hoe iemand heeft geantwoord.
- Kan de browser niets onthouden (opslag geblokkeerd), dan start de rondleiding niet vanzelf. Starten via
  het accountmenu blijft werken.

## Techniek

- Het adminpaneel bewaart de keuzes privé in `overlay/data/private/tour.json` en publiceert alleen de
  geldende waarden en hun herkomst naar `overlay/publish/tour.json`. De chat leest dat bestand als
  `/govchat-overlay/tour.json`.
- Draait het adminpaneel niet, of is het gepubliceerde bestand ongeldig, dan is er geen rondleiding.
- De rondleiding is onderdeel van de overlay ([`overlay/src/shared/tour.js`](../overlay/src/shared/tour.js))
  en wijzigt LibreChat niet. Ze herkent de knoppen aan vaste kenmerken van LibreChat, zoals
  `data-testid="model-selector-button"`. Controleer bij een LibreChat-upgrade of alle stappen nog verschijnen;
  een knop die niet meer wordt gevonden, valt stil weg uit de rondleiding.
- De keuze **Rondleiding** wordt aan het accountmenu van LibreChat toegevoegd, onder **Instellingen**.

## Tests

- [`tests/tour-settings.test.js`](../tests/tour-settings.test.js): voorrang en reset, validatie, het publieke
  bestand en de adminroutes (sessie, cross-site-bescherming, alleen de twee instellingen).
- [`tests/overlay/tour.test.js`](../tests/overlay/tour.test.js): de stappen en vragen (precies één goed
  antwoord, uitleg bij elk antwoord), wanneer de rondleiding vanzelf start en de plaatsing van het uitlegvenster.
- [`tests/overlay/tour-browser.cjs`](../tests/overlay/tour-browser.cjs): de rondleiding in een browser op een
  nagebootste chatpagina. Draai dit met `node tests/overlay/tour-browser.cjs`; het vraagt Playwright met
  Chromium en zit daarom niet in de regressiesuite.
