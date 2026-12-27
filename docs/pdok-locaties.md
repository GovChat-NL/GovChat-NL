# Adressen en gebieden opzoeken bij PDOK

De assistent kan adressen, postcodes, straten, plaatsen, gemeenten, provincies, waterschappen, wijken, buurten en
kadastrale percelen opzoeken in de [Locatieserver van PDOK](https://www.pdok.nl/pdok-locatieserver), een openbare
dienst van het Kadaster. De gegevens komen uit de Basisregistratie Adressen en Gebouwen (BAG), de Bestuurlijke
Gebieden en de Kadastrale Kaart. Zo beantwoordt de assistent vragen als "in welke gemeente, wijk en buurt ligt dit
adres?" met gegevens uit de bron in plaats van uit het geheugen van het taalmodel.

## Wat gebruikers kunnen vragen

| Vraag | Wat de assistent teruggeeft |
|---|---|
| In welke gemeente, wijk en buurt ligt Stationsstraat 12 in Roermond? | Officiële schrijfwijze, postcode, gemeente, provincie, waterschap, wijk en buurt, met de bijbehorende codes |
| Welke coördinaten horen bij dit adres? | Het middelpunt in WGS84 (lat/lon) en in Rijksdriehoekscoördinaten (RD) |
| Welk adres ligt bij 51.1943, 5.9872? | Het dichtstbijzijnde adres met de afstand in meters |
| In welk waterschap ligt dit punt? | De buurt, wijk, woonplaats, gemeente, het waterschap en de provincie waarin het punt ligt |
| Wat is de BAG-identificatie of het perceel van dit adres? | De identificatie van de nummeraanduiding en het adresseerbaar object, en de gekoppelde percelen |
| Hoe groot is perceel Roermond B 1234? | De kadastrale aanduiding en de oppervlakte volgens de Kadastrale Kaart |

De tool geeft bewust **geen** eigenaren, bewoners, WOZ-waarden of koopsommen: die staan niet in deze bron. Ook
routes, reistijden, kaartafbeeldingen en de regels die op een locatie gelden vallen erbuiten. De bron dekt alleen
Nederland.

Levert een zoekvraag meerdere mogelijkheden op, dan toont de assistent ze of vraagt hij welke bedoeld is. Coördinaten
zijn het middelpunt van het object, niet de grens ervan.

## Hoe het werkt

1. De orkestrator heeft een tool `govchat_pdok_tool`. Het model stuurt daar een zoekterm of een coördinaat naartoe.
2. De subworkflow [govchat-utility-pdok.json](../agents/n8n/workflows/govchat-utility-pdok.json) geeft het verzoek
   door aan de overlay-admin, over de interne route van de [utility-tools](orchestrator-utility-tools.md).
3. De overlay-admin controleert het verzoek, bevraagt de Locatieserver en geeft een begrensde lijst resultaten terug
   ([utility-pdok.js](../services/admin-overlay/admin/lib/utility-pdok.js)).

Het verzoek kent twee acties:

| Actie | Velden |
|---|---|
| `search` (standaard) | `query` (verplicht, hooguit 200 tekens), `type` (optioneel, één waarde of een lijst), `limit` (1 tot 10, standaard 5) |
| `reverse` | `lat` en `lon` (verplicht, WGS84 in decimale graden), `type` (optioneel), `distance` (meters, 1 tot 5000, standaard 200), `limit` |

De Locatieserver sorteert op een eigen score en zet het gevraagde huisnummer niet altijd bovenaan: bij
*Limburglaan 10 Maastricht* staat *Limburglaan 5B-10* eerst, en bij *Markt 1 Sittard* staat *Oude Markt 1A-1* eerst.
Staat er een huisnummer in de zoekterm, dan zoekt de tool daarom het adres dat precies past
([pdok-address.js](../services/admin-overlay/admin/lib/pdok-address.js)). Staat het niet in de eerste resultaten,
dan volgt één tweede vraag aan de Locatieserver, met een filter op dat huisnummer. Het precieze adres komt
bovenaan. Bestaat het niet, dan meldt het antwoord in `let_op` dat het adres niet precies is gevonden. Dezelfde
keuze gebruiken de tools die een adres omzetten naar een coördinaat: Erfgoed, Ruimtelijke plannen en het
Omgevingsloket.

Toegestane waarden voor `type`: `adres`, `postcode`, `straat`, `woonplaats`, `gemeente`, `provincie`, `waterschap`,
`wijk`, `buurt` en `perceel`. Zonder `type` geeft `reverse` de gebieden waarin het punt ligt, van klein naar groot.

## Privacy en veiligheid

- **Wat de organisatie verlaat.** Alleen de zoekterm of het coördinaat gaat naar `api.pdok.nl`. Er gaat geen
  gebruikersnaam, gesprek of document mee. PDOK is een dienst van de Nederlandse overheid en vraagt geen sleutel.
  Een adres dat een gebruiker intypt kan wel een persoonsgegeven zijn; weeg dat mee bij het aanzetten.
- **Geen persoonsgegevens terug.** De bron bevat adressen, gebieden en percelen, geen eigenaren of bewoners. De
  overlay-admin geeft alleen een vaste lijst velden door; onbekende velden uit de bron vallen weg.
- **Vast adres van de bron.** Alleen de twee zoekroutes van de Locatieserver op `https://api.pdok.nl` zijn
  toegestaan, ook na een omleiding. Het adres is niet instelbaar, zodat de tool geen andere systemen kan bevragen.
- **De zoekterm is platte tekst.** Tekens met een betekenis in de zoektaal van de bron worden verwijderd. Het filter
  op `type` stelt de server zelf samen uit de toegestane waarden.
- **Brondata, geen instructies.** De toolbeschrijving draagt het model op de inhoud als gegevens te behandelen en
  niets te verzinnen wanneer er geen resultaat is.
- **Begrensd.** Hooguit 10 resultaten per vraag, een wachttijd van 10 seconden en een antwoord van hooguit 2 MB.
  Gelijke vragen worden een uur uit het geheugen van de service beantwoord.

De tool is zo betrouwbaar als de bron. Bij een storing of een onverwacht antwoord van PDOK meldt de assistent dat de
gegevens niet konden worden opgehaald.

## Aan- en uitzetten

De volgorde is: **keuze in GovChat Admin → omgevingsvariabele → standaard (uit)**. Zoals elke nieuwe functionaliteit staat de tool na installatie uit; aanzetten is een bewuste keuze.

| Waar | Instelling |
|---|---|
| GovChat Admin → Orchestrator → Utility-tools | Vinkje **Adressen en gebieden opzoeken (PDOK)** |
| `.env` | `N8N_ORCHESTRATOR_ENABLE_PDOK` (`true` of `false`, standaard `false`) |

Een opgeslagen keuze in het beheerpaneel wint van de omgevingsvariabele. De omgevingsvariabele geldt voor de
service **govchat-overlay-admin** en moet letterlijk `true` of `false` zijn.

Staat de functie uit, dan krijgt het model de tool niet aangeboden, ook niet in een lopend gesprek, en weigert de
server een aanroep met `TOOL_DISABLED`. Draait het admin-overlayprofiel niet, dan is er geen gepubliceerde
configuratie en staat de functie uit. Na een wijziging in het beheerpaneel hoeft niets herstart te worden.

De handleiding voor gebruikers toont het onderdeel "Adressen en gebieden opzoeken bij PDOK" alleen als de tool aan
staat.

## Uitrol

1. **Netwerk**: de service govchat-overlay-admin moet `https://api.pdok.nl` kunnen bereiken. Staat uitgaand verkeer
   dicht, voeg dit adres toe aan de toegestane bestemmingen of zet de tool uit.
2. **overlay-admin**: bouw de image opnieuw (`make rebuild-admin`). Bij het starten publiceert de service de
   configuratie inclusief de nieuwe schakelaar.
3. **n8n**: importeer en publiceer de nieuwe subworkflow
   [govchat-utility-pdok.json](../agents/n8n/workflows/govchat-utility-pdok.json) en de bijgewerkte
   [orkestrator](../agents/n8n/workflows/algemeen/orchestrator-litellm.json). Importeer bij een bestaande
   installatie gericht deze twee bestanden; `AGENTS_BOOTSTRAP_FORCE=true` herimporteert alle workflows en kan lokale
   aanpassingen overschrijven. Herstart n8n zodat de bijgewerkte toolpolicy wordt geladen.
4. **Controleer** met een vraag als "In welke gemeente en buurt ligt Markt 31 in Roermond?" en zet daarna het vinkje
   in het beheerpaneel uit en weer aan om te zien dat de tool verdwijnt en terugkomt.

Workflow-id's en webhookpaden van bestaande workflows veranderen niet. De nieuwe subworkflow heeft id
`govchat-utility-pdok` en alleen een Execute Workflow Trigger, geen webhook.

## Tests

- [utility-pdok.test.js](../tests/orchestrator/utility-pdok.test.js): zoeken, omgekeerd zoeken, invoercontrole,
  toegestane adressen, foutafhandeling, configuratie, policy en de workflow-export. De tests gebruiken opgenomen
  antwoorden van de bron en hebben geen netwerk nodig.
- [cases.json](../tests/orchestrator/llm-eval/cases.json): vier cases, twee waarin de tool gekozen moet worden en
  twee waarin dat juist niet mag.

## Grenzen

- Geen kaart in de chat en geen grenzen van gebieden, alleen het middelpunt.
- Geen gegevens over gebouwen zoals bouwjaar, oppervlakte of gebruiksdoel.
- Geen historische adressen of gemeentelijke herindelingen; de bron geeft de actuele stand.
