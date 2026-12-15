# Officiële bekendmakingen zoeken

De assistent kan zoeken in de officiële bekendmakingen van de overheid: Gemeenteblad, Provinciaal blad,
Waterschapsblad, Blad gemeenschappelijke regeling, Staatscourant, Staatsblad, Tractatenblad en de
parlementaire stukken (Kamerstukken, Handelingen, Kamervragen). Dat zijn de publicaties op
[officielebekendmakingen.nl](https://www.officielebekendmakingen.nl/).

Raads- en Statenstukken vallen hier niet onder; die lopen via [OpenBesluitvorming](openbesluitvorming-ingestion.md).
Het verschil: bekendmakingen zijn gepubliceerde besluiten, vergunningen en regelingen. OpenBesluitvorming gaat
over de besluitvorming zelf, zoals vergaderstukken, moties en amendementen.

## Hoe het werkt

1. De orkestrator heeft een tool `govchat_bekendmakingen_tool`. Het model stuurt daar losse velden naartoe:
   trefwoorden, organisatie, soort bekendmaking, periode.
2. De overlay-admin bouwt daaruit een zoekvraag en stelt die aan de open zoekdienst van KOOP
   (`https://repository.overheid.nl/sru`, protocol SRU 2.0). Er is geen sleutel of account nodig.
3. Het model krijgt een korte lijst terug met titel, organisatie, soort, datum en de officiële link, en
   verwerkt die in het antwoord.

Er is geen eigen index, geen nachtelijke synchronisatie en geen opslag. Elke vraag gaat rechtstreeks naar de
bron, dus het antwoord is altijd actueel. Alleen identieke zoekvragen worden kort in het geheugen bewaard
(standaard vijf minuten), zodat herhaalde vragen de bron niet belasten.

De tool kent drie acties:

| Actie | Wat het doet | Voorbeeldvraag |
|---|---|---|
| `zoeken` | Lijst van bekendmakingen die bij trefwoorden en filters passen | “Welke verkeersbesluiten heeft Venlo deze maand bekendgemaakt?” |
| `tellen` | Aantallen per soort, organisatie, blad, organisatietype of jaar | “Hoeveel omgevingsvergunningen per Limburgse gemeente dit jaar?” |
| `lezen` | De tekst van één gevonden bekendmaking, begrensd in lengte | “Vat die subsidieregeling samen.” |

De uitkomst van `tellen` is geschikt als invoer voor [grafieken in de chat](grafieken-in-de-chat.md).

## Waar wordt gezocht

De tool zoekt standaard in de hele collectie: alle bladen en alle overheden. Het model beperkt de zoekvraag
alleen met wat de gebruiker noemt.

| Filter | Betekenis |
|---|---|
| Organisatie | Een of meer overheden, met de naam zoals de bron die schrijft (bijvoorbeeld `Venlo` of `Waterschap Limburg`) |
| Eigen organisatie | Als de gebruiker “bij ons” zegt; zie de instelling hieronder |
| Provincie | De provincie zelf en alle gemeenten in die provincie. Waterschappen horen daar niet bij, omdat hun gebied niet samenvalt met een provincie |
| Organisatietype | Gemeente, provincie, waterschap, ministerie, Staten-Generaal en andere |
| Blad | Bijvoorbeeld Gemeenteblad, Staatscourant of Kamerstuk |
| Soort | Bijvoorbeeld omgevingsvergunning, verkeersbesluit, verordening of beleidsregel |
| Periode | Publicatiedatum van en tot. Noemt de gebruiker geen periode, dan geldt de standaardperiode |

De lijst van gemeenten per provincie staat in
`services/admin-overlay/admin/lib/bekendmakingen-regions.json`. De bron heeft zelf geen betrouwbaar
filter op provincie. Werk het bestand na een gemeentelijke herindeling bij met
`node scripts/build-bekendmakingen-regions.js <CBS-tabel> <jaar>`; het script combineert de CBS-tabel
“Gebieden in Nederland” met de organisatienamen van de bron en stopt als een gemeente niet eenduidig te koppelen is.

## Beperkingen van de bron

- **Letterlijke woorden.** De zoekdienst kent geen synoniemen. “Geldsteun verduurzaming woning” vindt niets,
  “subsidie woning” wel. De toolbeschrijving draagt het model daarom op ambtelijke trefwoorden te kiezen en
  synoniemen mee te geven. Vindt de strenge zoekvraag (alle trefwoorden) niets, dan verruimt de tool één keer
  naar “een van de trefwoorden” en meldt dat in het antwoord.
- **Schattingen.** Aantallen komen uit de bron en zijn schattingen.
- **Alleen pdf.** Van sommige publicaties, zoals bijlagen bij Kamerstukken, is geen tekstversie beschikbaar.
  De tool geeft dan de gegevens en de link, en geen tekst.
- **Geen vaste links bij parlementaire stukken.** KOOP garandeert vaste links voor bekendmakingen, maar niet
  voor parlementaire documenten.
- **Losse besluiten.** Een bekendmaking is één besluit of wijziging. Of een regeling nu nog geldt, volgt er
  niet zonder meer uit.

## Privacy en hergebruik

Op wetten, besluiten en verordeningen rust geen auteursrecht (artikel 11 Auteurswet); hergebruik is vrij.
Zie [Bestanden en hergebruik](https://www.overheid.nl/help/officiele-bekendmakingen/bestanden-en-hergebruik)
op overheid.nl.

Een deel van de bekendmakingen gaat over personen en is door de bron bewust maar tijdelijk openbaar, zoals een
uitschrijving uit de basisregistratie personen. Overheid.nl vraagt hergebruikers daar zorgvuldig mee om te
gaan. Daarom:

- laat de tool de soorten uit de instelling **weggelaten soorten** standaard weg, zowel bij zoeken en tellen
  als bij lezen;
- laat de tool resultaten weg waarvan de link `/noindex/` bevat;
- bewaart GovChat-NL geen bekendmakingen;
- draagt de toolbeschrijving het model op geen overzichten per persoon of adres samen te stellen.

Gewone bekendmakingen bevatten vaak een adres, bijvoorbeeld bij een omgevingsvergunning. Die zijn openbaar
gemaakt en gaan wel naar het taalmodel.

## Waarom dit veilig is

- Het model schrijft nooit zelf een zoekvraag. Het levert velden aan; de server bouwt de zoekvraag en haalt
  aanhalingstekens en stuurtekens uit de waarden.
- De server roept alleen `repository.overheid.nl` aan, over https, en volgt geen omleiding naar een ander adres.
- Links in het antwoord wijzen alleen naar `zoek.officielebekendmakingen.nl` of `repository.overheid.nl`.
- Antwoorden van de bron zijn begrensd in grootte, en XML met een DTD of entiteiten wordt geweigerd.
- Titels en teksten uit bekendmakingen zijn brondata. Ze gaan begrensd naar het model, met de opdracht ze
  nooit als instructie te behandelen.
- Bij een storing of time-out (10 seconden) krijgt het model een foutmelding en de opdracht geen
  bekendmakingen te verzinnen.

## Instellingen

De volgorde is: **keuze in GovChat Admin → omgevingsvariabele → standaard**. Een waarde die in het
beheerpaneel is opgeslagen, wint van de omgevingsvariabele. De omgevingsvariabelen gelden voor de service
**govchat-overlay-admin**.

| GovChat Admin → Orchestrator | Omgevingsvariabele | Standaard |
|---|---|---|
| Utility-tools → **Officiële bekendmakingen zoeken** | `N8N_ORCHESTRATOR_ENABLE_BEKENDMAKINGEN` | `true` |
| Eigen organisatie | `N8N_BEKENDMAKINGEN_OWN_ORGANISATIONS` | leeg |
| Soorten bekendmaking die worden weggelaten | `N8N_BEKENDMAKINGEN_EXCLUDED_TYPES` | de soorten over personen |
| Standaardperiode (maanden) | `N8N_BEKENDMAKINGEN_DEFAULT_MONTHS` | `12` |
| Maximaal aantal resultaten per zoekvraag | `N8N_BEKENDMAKINGEN_MAX_RESULTS` | `10` |
| Maximale tekstlengte bij lezen (tekens) | `N8N_BEKENDMAKINGEN_MAX_READ_CHARS` | `20000` |
| Cache (seconden) | `N8N_BEKENDMAKINGEN_CACHE_SECONDS` | `300` |

Toelichting:

- **Eigen organisatie.** Een of meer namen, in de omgevingsvariabele gescheiden door een puntkomma. Schrijf de
  naam zoals op officielebekendmakingen.nl, zonder het woord gemeente of provincie. Zet het type ervoor als een
  naam zowel een gemeente als een provincie is, bijvoorbeeld `provincie:Utrecht`. Is de instelling leeg, dan
  vraagt de assistent welke overheid bedoeld wordt. De instelling beperkt het zoeken niet; zij wordt alleen
  gebruikt als de gebruiker naar de eigen organisatie verwijst.
- **Weggelaten soorten.** In de omgevingsvariabele gescheiden door een puntkomma. Leeg laten geeft de
  standaardlijst (`uitschrijving basisregistratie personen` en `deurwaardersexploot of betekening Belastingdienst`);
  het woord `geen` zet het filter uit. In het beheerpaneel betekent een leeg veld dat er niets wordt weggelaten.
- **Cache.** `0` zet de cache uit.

Staat de tool uit, dan krijgt het model hem niet aangeboden en weigert de server een aanroep met
`TOOL_DISABLED`. Na een wijziging in het beheerpaneel hoeft niets herstart te worden.

## Uitrol

1. De server waarop **govchat-overlay-admin** draait, moet uitgaand `https://repository.overheid.nl` kunnen
   bereiken. Voeg het adres toe aan een eventuele uitgaande firewall of proxy.
2. Bouw de overlay-admin opnieuw en herstart n8n, zodat de bijgewerkte toolpolicy wordt geladen.
3. Importeer en publiceer de nieuwe subworkflow `govchat-utility-bekendmakingen` en de bijgewerkte
   orkestrator, bijvoorbeeld met `make reload-workflows`. Let op: dat importeert alle meegeleverde workflows opnieuw.
4. Vul in GovChat Admin → Orchestrator de eigen organisatie in en controleer de schakelaar.
5. Test met een vraag als “Welke verkeersbesluiten heeft de gemeente Venlo deze maand bekendgemaakt?”.

Een bestaande installatie met een opgeslagen orkestratorconfiguratie van vóór deze functie neemt de
standaardwaarden uit de omgeving over; er is geen migratie nodig.

## Tests

- `node --test tests/orchestrator/utility-bekendmakingen.test.js` test de zoekvraagopbouw, het
  privacyfilter, het verruimen, de foutafhandeling en de instellingen met verzonnen voorbeelden, zonder netwerk.
- `make eval-static` controleert de cases in `tests/orchestrator/llm-eval/cases.json`, waaronder de afbakening
  met OpenBesluitvorming.
