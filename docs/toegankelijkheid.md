# Toegankelijkheid

Overheidsorganisaties moeten hun websites en apps toegankelijk maken volgens WCAG 2.1 op niveau AA ([Besluit digitale toegankelijkheid overheid](https://wetten.overheid.nl/BWBR0040936/)). Ze moeten daarover ook een toegankelijkheidsverklaring publiceren. Dit document beschrijft hoe GovChat-NL dat toetst, wat het onderzoek heeft opgeleverd en wat een organisatie nog zelf moet doen. Een voorbeeldverklaring die je kunt overnemen staat in [toegankelijkheidsverklaring.md](toegankelijkheidsverklaring.md).

## Wat er automatisch wordt getoetst

Bij elke PR naar `dev` of `main`, en elke nacht, draait de stap *Toegankelijkheid* van de [end-to-end tests](../tests/e2e/README.md). Die stap gebruikt een echte, tijdelijke installatie en een browser (Chromium met Playwright). Hij toetst:

| Scherm | Licht | Donker | Telefoon (390 pixels) |
|---|---|---|---|
| Startscherm | ja | ja | ja |
| Versimpelaar, Vertaler, Anonimiseren, Transcriptie, Beleidskompas | ja, ook met de hulp geopend | ja, ook met de hulp geopend | ja |
| Chat: de onderdelen van GovChat (appknop, handleiding, rondleiding, kaarten) | ja | ja | ja |
| Beheerpaneel: het aanmeldscherm en elk scherm uit de zijbalk | ja | (het paneel heeft alleen een licht thema) | ja |

Per scherm gaan er drie controles overheen:

1. **axe-core.** Dat zijn de regels van WCAG 2.0, 2.1 en 2.2 op niveau A en AA die een programma kan controleren, zoals labels bij velden, namen van knoppen, kleurcontrast, taal van de pagina, kopstructuur en ARIA-gebruik. Een bevinding met impact *serious* of *critical* laat de toets mislukken. Lichtere bevindingen staan ter informatie in het verslag.
2. **Toetsenbord en focus** (WCAG 2.1.1, 2.4.3 en 2.4.7). De toets loopt met Tab door het scherm. Elk element dat de focus krijgt, moet zichtbaar zijn en een zichtbare focusmarkering hebben.
3. **Herschikken** (WCAG 1.4.10). Op 320 pixels breed mag het scherm niet horizontaal scrollen. Een tabel mag binnen een eigen scrollgebied breder zijn.

De chat zelf is LibreChat. Bevindingen in LibreChat staan in het verslag, maar laten de toets niet mislukken: we kunnen ze niet in deze repository oplossen. Een bevinding in een onderdeel van GovChat (alles met een id of klasse die begint met `gc-`) laat de toets wel mislukken.

Het verslag staat in de samenvatting van de CI-run en in het artefact `e2e-rapport-nepmodel-…`: `toegankelijkheid.md`, `toegankelijkheid.json` met elke bevinding, en een schermafbeelding van elk scherm in `toegankelijkheid/`.

Een eenheidstest (`tests/e2e/e2e-unit.test.js`) controleert dat elke app in `overlay/src/apps/` en elk scherm uit de zijbalk van het beheerpaneel in de toets staat. Een nieuwe app of beheerpagina zonder toets valt dus op.

### Lokaal draaien

```sh
npm ci --prefix tests/e2e
npx --prefix tests/e2e playwright install chromium
node tests/e2e/run.js up
node tests/e2e/run.js toegankelijkheid
node tests/e2e/run.js down
```

## Resultaat van het onderzoek (december 2026)

Bij de eerste run vond de toets de volgende problemen. Ze zijn alle opgelost.

| Waar | Probleem | WCAG | Oplossing |
|---|---|---|---|
| Versimpelaar, Vertaler, Anonimiseren | De link naar de chat had een vaste naam die afweek van de zichtbare tekst. Op een telefoon was de naam alleen via die vaste tekst te horen. | 2.5.3 | De naam komt uit de zichtbare tekst, die op een telefoon alleen visueel verborgen is |
| Beleidskompas | Geen kop van niveau 1 | 1.3.1, 2.4.6 | De paginatitel is een `h1` |
| Beheerpaneel: apps, Beleidskompas, crawler, assistent, transcriptie | Ongeveer 130 velden zonder gekoppeld label: een schermlezer las alleen "invoerveld" | 1.3.1, 4.1.2 | Labels zijn gekoppeld aan hun veld, ook in formulieren die in JavaScript worden opgebouwd (`admin-assets/form-labels.js`) |
| Beheerpaneel: Beleidskompas | Bestandsvelden zonder naam | 4.1.2 | Elk veld heeft een naam |
| Beheerpaneel: rondleiding | Knoppen waarvan de naam niet met de zichtbare tekst begon | 2.5.3 | De zichtbare tekst staat voorop in de naam |
| Beheerpaneel: elk scherm | De menuknop kreeg op een breed scherm de focus, maar was onzichtbaar | 2.4.7 | De knop bestaat alleen nog op een smal scherm |
| Beheerpaneel: ingesthistorie, status, wijzigingslogboek | Een brede tabel liet de hele pagina horizontaal scrollen, of het scrollgebied was niet met het toetsenbord te bereiken | 1.4.10, 2.1.1 | De tabel staat in een eigen scrollgebied met een naam, dat de focus kan krijgen |
| Beheerpaneel: wijzigingslogboek | Op een smal scherm verdween de kolom met het tijdstip, maar de kop bleef staan: elke waarde stond onder de verkeerde kop. Gevonden bij het maken van schermafbeeldingen, niet door de toets. | 1.3.1 | Het tijdstip blijft zichtbaar; alleen het adres valt weg |
| Beheerpaneel: crawler, rondleiding, documenten | Op 320 pixels liepen schakelaars, knoppen of lange woorden buiten het scherm | 1.4.10 | Teksten breken af en rijen stapelen op een smal scherm |

Kleurcontrast, paginataal, titels en de namen van knoppen gaven op de toegetoetste schermen geen bevindingen.

## Wat een programma niet kan toetsen

Een automatische toets vindt maar een deel van de mogelijke problemen. Wat overblijft, toets je met de hand. Doe dat bij elke grote wijziging aan een scherm, en laat het eens per jaar door een onafhankelijke partij onderzoeken volgens [WCAG-EM](https://www.w3.org/WAI/test-evaluate/conformance/wcag-em/). Pas daarmee kan een organisatie status A of B in haar verklaring zetten.

| Wat | Hoe |
|---|---|
| Schermlezer | Doorloop de chat, één app en het beheerpaneel met NVDA (Windows) en VoiceOver (macOS of iPhone). Worden statusmeldingen, zoals "vertaling klaar", voorgelezen? |
| Vergroten | Zoom tot 200 en 400 procent. Valt er tekst weg of overlapt er iets? |
| Tekstafstand | Vergroot regelafstand, woordafstand en letterafstand (WCAG 1.4.12). |
| Betekenis van teksten | Zijn foutmeldingen en instructies begrijpelijk, en zeggen ze hoe je het oplost (WCAG 3.3.1 en 3.3.3)? |
| Tijd | Kun je een sessie verlengen voordat je wordt afgemeld (WCAG 2.2.1)? |
| Media | Heeft een video in de handleiding ondertiteling (WCAG 1.2.2)? |
| Spraak en opname | Is Transcriptie bruikbaar zonder muis, en zonder het geluid te horen? |

## Regels voor nieuwe schermen

Zie [Een app aansluiten](apps/aansluiten.md#toegankelijkheid) en [Het beheerpaneel](beheerpaneel.md). Kort:

- Elk veld heeft een zichtbaar label met `for` en `id`, of het veld staat in het label.
- Een knop met alleen een icoon heeft een `aria-label`. Een knop met tekst heeft geen afwijkende `aria-label`, of een die met de zichtbare tekst begint.
- Gebruik de gedeelde focusstijl. Zet nooit `outline: none` zonder een andere zichtbare markering.
- Een brede tabel staat in een scrollgebied met `tabindex="0"`, `role="region"` en een `aria-label`.
- Eén `h1` per scherm, en geen niveaus overslaan.
- Controleer licht, donker en 320 pixels breed.
