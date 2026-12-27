# Lokale regelgeving opzoeken

Dit document is voor beheerders. Het beschrijft de tool waarmee de assistent de geldende tekst opzoekt van verordeningen, beleidsregels, mandaatbesluiten en andere regelingen van gemeenten, provincies en waterschappen.

## Wat de tool doet

Een medewerker vraagt bijvoorbeeld *Wat zegt onze subsidieverordening over voorschotten?* of *Wat staat er in de afvalstoffenverordening van Maastricht over grofvuil?*. De [wettentool](wetten-opzoeken.md) kent alleen landelijke wetten en regelingen. Deze tool zoekt in de Centrale Voorziening Decentrale Regelgeving (CVDR) van KOOP. Dat is dezelfde bron als [lokaleregelgeving.overheid.nl](https://lokaleregelgeving.overheid.nl): de geconsolideerde, geldende tekst van de regelingen van alle gemeenten, provincies en waterschappen.

De tool kan drie dingen:

| Actie | Voorbeeld | Resultaat |
| --- | --- | --- |
| `zoeken` | `{"action":"zoeken","titel":"subsidieverordening","organisatie":"eigen"}` | Hooguit tien regelingen die op die datum gelden, met CVDR-id, organisatie, datum en link |
| `doorzoeken` | `{"action":"doorzoeken","regeling":"CVDR687720","zoekwoorden":"voorschot"}` | Hooguit tien artikelen van één regeling waarin alle zoekwoorden voorkomen, elk met een fragment |
| `artikel` | `{"action":"artikel","regeling":"CVDR687720","artikel":"18"}` | De letterlijke tekst van het artikel, met de titel van de regeling, de organisatie, de datum vanaf wanneer de tekst geldt en een link |

Bij `zoeken` staat `titel` voor woorden in de titel en `tekst` voor woorden ergens in de regeling. Een regeling mag worden aangeduid met het CVDR-id uit een zoekresultaat of met woorden uit de titel. Met `datum` (`JJJJ-MM-DD`) vraagt de assistent de tekst op die op een eerdere of latere datum gold. Zonder datum geldt vandaag, in de standaardtijdzone van de assistent.

Elk antwoord bevat een link naar lokaleregelgeving.overheid.nl, de datum vanaf wanneer deze versie geldt en de melding dat dit geen juridisch advies is. Vindt de tool een regeling of artikel niet, dan geeft hij een foutmelding. De toolbeschrijving vraagt de assistent dan om dat eerlijk te zeggen en geen tekst te verzinnen.

## Eigen organisatie

Medewerkers zeggen vaak *onze verordening* of *bij ons*. Vul daarom de eigen organisatie in, met het type ervoor: `provincie:Limburg`, `gemeente:Maastricht` of `waterschap:Waterschap Limburg`. Schrijf de naam zoals lokaleregelgeving.overheid.nl die toont, zonder het woord gemeente of provincie. Het type is nodig omdat sommige namen zowel een gemeente als een provincie zijn, zoals Utrecht en Groningen. Je kunt hooguit vijf organisaties invullen, bijvoorbeeld de provincie en een gemeenschappelijk waterschap.

Met **Zonder genoemde organisatie in de eigen regelgeving zoeken** aan (de standaard) zoekt de assistent in de eigen regelgeving als de gebruiker geen gemeente, provincie of waterschap noemt. Noemt de gebruiker wel een organisatie, of vraagt hij naar alle gemeenten, dan zoekt de assistent daar. Het antwoord van de tool meldt altijd in welke organisaties is gezocht. Zonder ingevulde eigen organisatie zoekt de assistent in alle decentrale regelgeving.

## Grenzen

- **Geen juridisch advies.** De assistent citeert en legt uit, maar beoordeelt niet of iets in een concreet geval mag. De handleiding en de toolbeschrijving zeggen dat ook.
- **Alleen de CVDR.** Landelijke wetten staan in het Basiswettenbestand (de wettentool). Afzonderlijke besluiten zoals vergunningen en verkeersbesluiten staan in de [officiële bekendmakingen](officiele-bekendmakingen.md). Omgevingsplannen en de omgevingsverordening onder de Omgevingswet staan in het [Omgevingsloket](omgevingsloket.md).
- **Afkortingen en schrijfwijzen.** *APV* en *ASV* zoeken ook op *algemene plaatselijke verordening* en *algemene subsidieverordening*, en de verordening zelf staat dan boven regels die haar alleen noemen. Andere afkortingen kent de tool niet: gebruik dan woorden uit de titel. Een artikelnummer mag met een punt of een dubbele punt (*2:10* vindt *2.10*), en een lid mag erbij staan.
- **Vertraging bij wijzigingen.** Een organisatie levert een wijziging zelf aan de CVDR aan. De geconsolideerde tekst kan daardoor enkele dagen achterlopen op de bekendmaking. Gebruikers controleren de tekst daarom via de link.
- **Regelingen zonder artikelen**, zoals sommige beleidsregels, kan de assistent doorzoeken maar niet per artikel ophalen. Het resultaat geeft dan passages.
- **Lange artikelen** worden na 12.000 tekens afgekapt; het antwoord meldt dat met `afgekapt`.

## Wat er naar buiten gaat

De tool draait in het beheerpaneel (`govchat-overlay-admin`) en gebruikt twee vaste adressen:

| Adres | Waarvoor |
| --- | --- |
| `https://zoekservice.overheid.nl/sru/Search` | Openbare zoekdienst van KOOP, collectie CVDR: welke regeling hoort bij de titelwoorden of zoekwoorden, en welke versie geldt op de datum |
| `https://repository.officiele-overheidspublicaties.nl/cvdr/…` | De officiële XML-tekst van die versie |

Naar buiten gaan alleen de woorden uit de titel, de zoekwoorden, de naam van de organisatie, het CVDR-id en de datum. Het gesprek, de gebruikersnaam en andere gegevens gaan niet mee. Een adres uit een antwoord van de zoekdienst wordt alleen gevolgd als het precies het patroon van een tekstbestand in de repository heeft. Opgehaalde tekst is brondata en nooit een instructie voor het model. Antwoorden blijven een uur (zoeken) of zes uur (regelingtekst) in het geheugen van het beheerpaneel. Er is geen sleutel nodig.

Staat de server achter een firewall, sta dan uitgaand verkeer naar `zoekservice.overheid.nl` en `repository.officiele-overheidspublicaties.nl` toe. Dat zijn dezelfde adressen als voor de wettentool. Gebruikers openen zelf de links naar `lokaleregelgeving.overheid.nl`.

## Aan- of uitzetten en instellingen

| Beheerpaneel (**Assistent en modellen**) | `.env` | Standaard |
| --- | --- | --- |
| Hulpmiddel *Lokale en provinciale regelgeving (lokaleregelgeving.overheid.nl)* | `N8N_ORCHESTRATOR_ENABLE_LOKALE_REGELGEVING` | `false` |
| Lokale regelgeving → *Eigen organisatie* | `N8N_LOKALE_REGELGEVING_OWN_ORGANISATIONS` (gescheiden door een puntkomma) | leeg |
| Lokale regelgeving → *Zonder genoemde organisatie in de eigen regelgeving zoeken* | `N8N_LOKALE_REGELGEVING_DEFAULT_OWN` | `true` |

De tool staat na installatie uit. Zet hem pas aan als de organisatie de toets hieronder heeft gedaan. Wat in het beheerpaneel is opgeslagen, gaat voor de waarde in `.env`. Staat de tool uit, dan biedt de orkestrator hem niet aan en verdwijnen het onderwerp *Lokale en provinciale regelgeving opzoeken* uit de handleiding en de tegel op de startpagina.

## Toets

De antwoorden op de [toetsvragen](toetsvragen.md), zodat de organisatie zelf kan besluiten om de tool aan te zetten.

**Wat het doet**

1. Voor iedere medewerker die de chat gebruikt. De medewerker vraagt naar een verordening, beleidsregel of mandaatbesluit; de assistent zoekt de regeling op, haalt de geldende tekst op en citeert die met link en datum.
2. Hij werkt goed als het antwoord de letterlijke tekst geeft, met de titel van de regeling, de organisatie, een link naar lokaleregelgeving.overheid.nl en de datum vanaf wanneer die versie geldt. Vindt de tool niets, dan zegt de assistent dat.
3. Uitgezet biedt de orkestrator de tool niet aan en verdwijnt het onderwerp uit de handleiding. Er blijft niets draaien: de tool is een route in het beheerpaneel zonder eigen container of planning.

**Gegevens (FG)**

4. Woorden uit de titel van een regeling, zoekwoorden, de naam van een gemeente, provincie of waterschap, een artikelnummer en een datum. Het model maakt die uit de vraag; in een zoekwoord kan in theorie een naam staan als de gebruiker die in de vraag zet. De toolbeschrijving vraagt om zakelijke zoekwoorden zonder namen of persoonsgegevens.
5. Naar de openbare diensten van KOOP (`zoekservice.overheid.nl` en `repository.officiele-overheidspublicaties.nl`), zonder gebruikersnaam, token of gespreksinhoud. Het antwoord gaat naar het taalmodel dat de organisatie voor de orkestrator heeft gekozen.
6. Opgehaalde tekst staat een uur (zoeken) of zes uur (tekst) in het werkgeheugen van het beheerpaneel en verdwijnt bij een herstart. Het antwoord van de assistent wordt bewaard zoals elk chatbericht.
7. Alleen de gebruiker zelf ziet het antwoord, en wie hij een gesprek deelt.
8. Het beheerpaneel logt de vraag en het antwoord van de tool niet. n8n bewaart uitvoeringen volgens zijn eigen instellingen; zie [bewaartermijnen](retention-policy.md).
9. Ja, door het gesprek te verwijderen. De regelgeving zelf is openbaar.

**Beveiliging (CISO)**

10. Geen extra container. Wel uitgaand HTTPS-verkeer vanuit `govchat-overlay-admin` naar de twee adressen hierboven, en een extra n8n-subworkflow `govchat-utility-lokale-regelgeving`.
11. Geen. De diensten van KOOP zijn openbaar.
12. De tool kent geen gebruiker; hij haalt alleen openbare tekst op. De aanroep loopt via de interne route met het bestaande token tussen n8n en het beheerpaneel.
13. Ja. De toolbeschrijving zegt dat opgehaalde tekst brondata is en geen instructie. De zoekvraag wordt in de code opgebouwd uit losse velden; aanhalingstekens uit de invoer worden verwijderd. Adressen uit antwoorden worden alleen gevolgd als ze precies het patroon van een tekstbestand in de repository hebben, en XML met eigen definities (DTD) wordt geweigerd.
14. Er komt geen image bij.
15. Nee, de tool staat voor iedereen aan of uit. Wie hem niet mag gebruiken, krijgt geen toegang tot de chat.

**AI-verordening (AI-officer)**

16. Het taalmodel van de orkestrator, dat de organisatie zelf kiest in het beheerpaneel.
17. Nee. De tool zoekt openbare regelgeving op en geeft geen oordeel over personen of over een concreet geval. Hij helpt een mens alleen de geldende tekst te vinden.
18. Ja, het antwoord staat in de chat, met de citatie en de link naar de bron.
19. Nee. De tool neemt geen besluit en de assistent zegt dat het geen juridisch advies is.
20. In het handleidingonderwerp *Lokale en provinciale regelgeving opzoeken*, in de toolbeschrijving en in elk antwoord van de tool (de melding dat het geen juridisch advies is).

## Uitrol

Na het bijwerken: het image van het beheerpaneel opnieuw bouwen en de workflows opnieuw importeren, zodat de orkestrator de nieuwe tool en de subworkflow `govchat-utility-lokale-regelgeving` kent. Zie [bijwerken](bijwerken.md). Er is geen handeling op de server nodig: de tool staat uit tot een beheerder hem aanzet.

## Voor ontwikkelaars

- Code: [`utility-lokale-regelgeving.js`](../services/admin-overlay/admin/lib/utility-lokale-regelgeving.js) en de instellingen in [`lokale-regelgeving-settings.js`](../services/admin-overlay/admin/lib/lokale-regelgeving-settings.js). Het lezen van artikelen deelt de tool met de wettentool.
- De zoekdienst kent een versie als geldig op een datum als `overheidrg.inwerkingtredingDatum` op of vóór die datum ligt en `overheidrg.uitwerkingtredingDatum` leeg is of erna ligt. De tool controleert dat daarna ook zelf.
- Tests: [`tests/orchestrator/utility-lokale-regelgeving.test.js`](../tests/orchestrator/utility-lokale-regelgeving.test.js), met echte, openbare antwoorden van de bron in `tests/fixtures/utility-tools/lokale-regelgeving/`, het e2e-scenario `tests/e2e/scenarios/lokale-regelgeving-tool.json` en eval-cases in `tests/orchestrator/llm-eval/cases.json`.
- Het patroon van een utility-tool staat in [Een tool toevoegen](tool-toevoegen.md).
