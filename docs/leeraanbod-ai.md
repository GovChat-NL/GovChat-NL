# Leeraanbod over AI

Organisaties die AI inzetten, moeten volgens de AI-verordening (artikel 4) zorgen dat hun medewerkers voldoende
weten van AI. Voor overheden is er gratis leeraanbod, bijvoorbeeld van de RijksAcademie voor Digitalisering en
Informatisering Overheid (RADIO). GovChat-NL kan daarnaar verwijzen op de plek waar een gebruiker er het meest aan
heeft: aan het einde van de rondleiding, na de controlevragen over werken met AI, en in de handleiding.

GovChat-NL linkt alleen. Het neemt geen inhoud van het leeraanbod over en houdt niet bij wie welke cursus volgt. Dat
hoort in het leerplatform zelf of in het HR-systeem.

## Wat gebruikers zien

Staat er minstens één link in de lijst, dan:

- toont het slotscherm van de rondleiding een blok **Meer leren over AI** met de links;
- staat in de handleiding, in het hoofdstuk met de rondleiding, het onderwerp **Meer leren over AI** met dezelfde
  links.

Is de lijst leeg (de standaard), dan verschijnen het blok en het onderwerp niet.

Per link ziet de gebruiker de titel en, als die er is, een korte omschrijving. Een link opent in een nieuw tabblad.
De browser stuurt geen verwijzer mee en GovChat-NL zet niets over de gebruiker in het adres.

## Instellen

Voorrang: instelling in het beheerpaneel → omgevingsvariabele → geen links.

**Beheerpaneel.** In **GovChat Admin → Rondleiding**, onderaan bij **Meer leren over AI**, voeg je links toe met
een titel, een adres en eventueel een korte omschrijving, zet je ze in de gewenste volgorde en klik je op **Links
opslaan**. Een lege lijst opslaan verbergt de links, ook als de omgevingsvariabele er wel heeft. **Terug naar
serverinstellingen** verwijdert de lijst uit het beheerpaneel; dan geldt de omgevingsvariabele weer. Gebruikers zien
een wijziging na het herladen van de chat.

**Omgevingsvariabele.** `GOVCHAT_LEARNING_LINKS` op de service `govchat-overlay-admin` bevat een JSON-lijst:

```
GOVCHAT_LEARNING_LINKS='[{"title":"Naam van de cursus","description":"Korte omschrijving","url":"https://..."}]'
```

Regels voor de lijst, in het beheerpaneel en in de omgevingsvariabele:

- hooguit 12 links;
- een titel van hooguit 100 tekens, een omschrijving van hooguit 300 tekens (mag leeg zijn);
- een adres dat met `https://` of `http://` begint, zonder gebruikersnaam of wachtwoord, en niet twee keer hetzelfde
  adres.

Een ongeldige waarde in de omgevingsvariabele wordt niet stil vervangen. Het beheerpaneel meldt wat er mis is en er
verschijnen geen links tot de waarde is hersteld of er in het beheerpaneel een lijst is opgeslagen.

De lijst staat in een publiek leesbaar bestand van de installatie (`/govchat-overlay/learning-links.json`). Zet er
dus geen vertrouwelijke adressen of namen in. Een adres op het intranet mag wel: wie geen toegang heeft, komt
simpelweg niet verder.

## Voorbeeldlijst

Gratis aanbod voor medewerkers van overheden. Controleer de adressen en voorwaarden voordat je ze overneemt: het
aanbod wordt door anderen bijgehouden en kan veranderen. Laatst gecontroleerd op **16 december 2026**.

| Titel | Omschrijving | Adres |
| --- | --- | --- |
| RADIO Leerplatform | E-learnings, webinars en microlearnings van de RijksAcademie voor Digitalisering en Informatisering Overheid, sinds januari 2024 gratis voor alle overheden. Met onder meer de Basisopleiding AI en Data. | `https://leerplatform.it-academieoverheid.nl/` |

Als waarde voor `GOVCHAT_LEARNING_LINKS`:

```
GOVCHAT_LEARNING_LINKS='[{"title":"RADIO Leerplatform","description":"Gratis e-learnings, webinars en microlearnings voor alle overheden, waaronder de Basisopleiding AI en Data.","url":"https://leerplatform.it-academieoverheid.nl/"}]'
```

Voeg daar het eigen aanbod van je organisatie aan toe, zoals een interne cursus over de AI-richtlijn of een
inloopspreekuur.

## Techniek

- Het beheerpaneel bewaart de lijst privé in `overlay/data/private/learning-links.json` en publiceert de geldende
  lijst met de herkomst (`admin`, `environment` of `default`) in `overlay/publish/learning-links.json`.
- De chat haalt dat bestand één keer per pagina op ([`overlay/src/shared/learning-links.js`](../overlay/src/shared/learning-links.js)),
  neemt alleen geldige links over en zet ze altijd als tekst in de pagina, nooit als HTML.
- Het handleidingsonderwerp `meer-leren-over-ai` vraagt de eigenschap `learning`. Die krijgt de handleiding alleen als
  de lijst minstens één link heeft.
- Tests: [`tests/learning-links.test.js`](../tests/learning-links.test.js) (opslag, voorrang, controles, beheerroutes
  en de handleiding), [`tests/overlay/learning-links.test.js`](../tests/overlay/learning-links.test.js) (wat de chat
  overneemt) en de browsercontrole [`tests/overlay/tour-browser.cjs`](../tests/overlay/tour-browser.cjs).
