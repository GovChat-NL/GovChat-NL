# Klikbare bronnen uit de kennisbank in de chat

Als de assistent een document uit de [centrale documentbibliotheek](document-library.md) (de kennisbank)
aanhaalt, staat die bron als klikbaar kaartje in het antwoord. Het kaartje toont het bestandstype
(PDF, Word, Excel, PowerPoint of tekst) en de titel. Een klik opent een leespaneel naast het gesprek:

- **Document**: het echte PDF-bestand, in de PDF-weergave van de browser. Andere bestandstypen kan de
  browser niet tonen; die download je met de knop *Downloaden*.
- **Aangehaalde passage**: de uitgelezen tekst van het document, met de aangehaalde passage gemarkeerd
  en direct in beeld.

Zonder deze functie noemt de assistent bronnen als gewone tekst met identifiers tussen haken.

LibreChat zelf wordt hiervoor niet aangepast. De bestaande GovChat-overlay herkent de bronlinks en
toont het paneel.

## Instellen

Er zijn twee instellingen. Voor beide geldt: instelling in het adminpaneel → omgevingsvariabele → ingeschakeld.

| Instelling | Omgevingsvariabele | Adminpaneel (Documenten → Bronnen in de chat) | Uitgeschakeld |
| --- | --- | --- | --- |
| Klikbare bronnen | `DOCUMENT_LIBRARY_SOURCE_LINKS` | Klikbare bronnen | Bronnen blijven gewone tekst. |
| Origineel bestand tonen | `DOCUMENT_LIBRARY_SOURCE_ORIGINALS` | Origineel bestand tonen | Het paneel toont alleen de uitgelezen tekst, zonder PDF en zonder downloadknop. |

**Adminpaneel.** Schakel een instelling in of uit. Het paneel toont waar de actieve waarde vandaan komt.
*Terug naar standaard* verwijdert alleen de keuze uit het adminpaneel; daarna geldt weer de
omgevingsvariabele of de standaard. Een wijziging werkt direct. Herstarten is niet nodig.

**Omgevingsvariabelen.** Zet de variabelen in de private omgeving van de documentbibliotheek
(zie [`.env.document-library.example`](../.env.document-library.example)) op `true` of `false`.
Leeg betekent ingeschakeld. De [bibliotheek-overlay](../docker-compose.document-library.yml) geeft
de waarden door aan `govchat-overlay-admin`. Maak die container opnieuw aan na een wijziging.
Een andere waarde dan `true` of `false` is ongeldig. De functie staat dan uit en het adminpaneel
meldt dat de instelling onbekend is.

De instellingen bepalen alleen de weergave. Wie documenten mag raadplegen regel je met
*Documenten raadplegen in GovChat* op dezelfde pagina.

## Zo werkt het

1. De gateway in `govchat-overlay-admin` voegt aan elke bron die de assistent uit de bibliotheek ontvangt
   een veld `link` toe, in de vorm `#kennisbank/<document-id>/<versie-id>/<passagenummer>`.
   De link bevat alleen identifiers die de bibliotheek zelf teruggaf: geen host, pad, bestandsnaam of token.
2. De n8n-workflow van de bibliotheek accepteert de link alleen als die exact bij de identifiers van het
   resultaat hoort. De orkestrator neemt hem letterlijk over als Markdown-link met de titel als tekst.
   Het model stelt nooit zelf een link samen.
3. De overlay ([`source-links.js`](../overlay/src/shared/source-links.js)) geeft zulke links het uiterlijk
   van een kaartje en opent bij een klik het leespaneel. De tekst komt van de bestaande route
   `/govchat-api/document-library/documents/<id>/content`, met de aanmelding van de gebruiker.
4. Het originele bestand komt van `/govchat-api/document-library/documents/<id>/original`. De gateway
   haalt het met de beheersleutel op bij de bibliotheek; die sleutel verlaat de gateway niet.
   De browser toont de PDF vanuit het geheugen en bewaart niets (`no-store`).

## Privacy en beveiliging

- Het leespaneel gebruikt dezelfde toegangscontrole als de assistent: een aangemelde gebruiker, de
  ingeschakelde bibliotheek en de actuele gepubliceerde versie. Een link geeft zelf geen toegang.
- **Origineel bestand.** Alle aangemelde gebruikers mogen elk gepubliceerd document al raadplegen.
  Met *Origineel bestand tonen* krijgen zij ook het bestand zelf. Dat kan meer bevatten dan de uitgelezen
  tekst, zoals opmaak, afbeeldingen, documenteigenschappen en bij Office-bestanden opmerkingen of
  verborgen onderdelen. Publiceer alleen bestanden die in hun geheel voor iedereen bedoeld zijn, of
  schakel de instelling uit.
- Alleen een echte PDF wordt in de browser getoond. Elk ander bestandstype is uitsluitend een download;
  de browser voert het nooit uit als pagina.
- De uitgelezen tekst kan in opmaak, tabellen en paginanummers afwijken van het origineel.
- Documenttekst is onbetrouwbare data. De overlay schrijft tekst en titels alleen als platte tekst.
- Is een document ingetrokken of vervangen door een nieuwere versie, dan meldt het paneel dat en toont
  het geen oude tekst. Vraag de assistent dan de bron opnieuw op te zoeken.
- Gedeelde of geëxporteerde gesprekken bevatten de titel en de link, niet de documenttekst.

## Uitrol

De wijziging raakt de overlay-bestanden, `govchat-overlay-admin`, de bibliotheekdienst en twee
n8n-workflows (`govchat-orchestrator-litellm` en `govchat-document-library`). Bouw `govchat-overlay-admin` en
`document-library` opnieuw en importeer de workflows met de gebruikelijke bootstrapprocedure.
Workflow-id's en webhookpaden zijn niet gewijzigd. Gebruikers laden de chatpagina opnieuw om de
bijgewerkte overlay te krijgen.

Bestaande gesprekken met bronnen tussen haken blijven ongewijzigd; alleen nieuwe antwoorden krijgen kaartjes.

## Tests

```sh
node --test tests/document-library-source-links.test.cjs tests/overlay/source-links.test.js
node tests/overlay/source-links-browser.cjs   # vereist Playwright met Chromium
python3 -m pytest tests/document_library/test_api.py
```
