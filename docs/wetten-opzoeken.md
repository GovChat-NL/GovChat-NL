# Geldende wetten en regelingen opzoeken

Dit document is voor beheerders. Het beschrijft de tool waarmee de assistent de geldende tekst van Nederlandse wetten en regelingen opzoekt.

## Wat de tool doet

Een gebruiker vraagt bijvoorbeeld *Wat zegt artikel 5.1 van de Woo?* of *Welke artikelen van de Omgevingswet gaan over participatie?*. Zonder deze tool antwoordt de assistent uit de algemene kennis van het model, en die kan verouderd of fout zijn. Met de tool haalt de assistent de geldende, geconsolideerde tekst op uit het Basiswettenbestand (BWB) van KOOP. Dat is dezelfde bron als [wetten.overheid.nl](https://wetten.overheid.nl).

De tool kan drie dingen:

| Actie | Voorbeeld | Resultaat |
| --- | --- | --- |
| `article` | `{"action":"article","law":"Woo","article":"5.1"}` | De letterlijke tekst van het artikel, met de titel van de regeling, een link en de datum waarop de tekst geldt |
| `find` | `{"action":"find","law":"Omgevingswet","query":"participatie"}` | Hooguit tien artikelen waarin alle zoekwoorden voorkomen, elk met een fragment en een link |
| `search` | `{"action":"search","query":"Wet open overheid"}` | Regelingen die op die datum gelden, met BWB-id en link |

Met de optionele [wettenindex](wettenindex.md) komt er een vierde actie bij, `discover`: die zoekt in de hele wetgeving welke artikelen bij een vraag passen, ook als de gebruiker de wet niet noemt. De index wijst alleen aan; het citaat komt daarna altijd via `article` uit de officiële bron.

Een regeling mag worden aangeduid met de officiële afkorting (Woo, Awb), de titel of het BWB-id (zoals `BWBR0045754`). Met `date` (`JJJJ-MM-DD`) vraagt de assistent de tekst op die op een eerdere of latere datum gold. Zonder datum geldt vandaag, in de standaardtijdzone van de assistent.

De tool herkent de gewone schrijfwijzen van een artikel:

- *Artikel 6.7 Awb* vindt artikel 6:7, en *artikel 5:1 Woo* vindt artikel 5.1. Een punt telt als een dubbele punt als er zo precies één artikel past.
- Een lid of onderdeel mag erbij staan (*artikel 160 lid 1 onder a*): de tool haalt het hele artikel op.
- Het Burgerlijk Wetboek bestaat uit boeken, elk een eigen regeling. Bij *artikel 6:162 BW* kiest de tool Boek 6 en daarin artikel 162.

Elk antwoord bevat een link naar wetten.overheid.nl, de datum vanaf wanneer deze versie geldt en de melding dat dit geen juridisch advies is. Vindt de tool een artikel of regeling niet, dan geeft hij een foutmelding. De toolbeschrijving vraagt de assistent dan om dat eerlijk te zeggen en geen tekst te verzinnen.

## Grenzen

- **Geen juridisch advies.** De assistent citeert en legt uit, maar beoordeelt niet of iets in een concreet geval mag. De handleiding en de toolbeschrijving zeggen dat ook.
- **Alleen het Basiswettenbestand.** Rechtspraak en wetsvoorstellen zitten er niet in. Verordeningen, beleidsregels en mandaatbesluiten van gemeenten, provincies en waterschappen zoekt de assistent met een aparte tool op; zie [lokale regelgeving opzoeken](lokale-regelgeving.md).
- **Geen Europese verordeningen.** De AVG, de AI-verordening, de digitaledienstenverordening (DSA), de Dataverordening en eIDAS gelden rechtstreeks en staan niet in het Basiswettenbestand. Vraagt iemand naar *artikel 6 AVG*, dan geeft de tool de fout `NOT_IN_SOURCE` met een link naar de tekst op EUR-Lex, en de assistent zegt dat hij die tekst niet kan citeren. Zonder deze controle kwam artikel 6 van de Uitvoeringswet AVG terug, en dat is een andere tekst. De Uitvoeringswet AVG zelf (*UAVG*) staat wel in de bron.
- **Vertraging bij wijzigingen.** Rond 1 januari en 1 juli wijzigen veel regelingen. De geconsolideerde tekst kan dan enkele dagen achterlopen. Gebruikers controleren de tekst daarom via de link.
- **Lange artikelen** worden na 12.000 tekens afgekapt; het antwoord meldt dat met `truncated`.

## Wat er naar buiten gaat

De tool draait in het beheerpaneel (`govchat-overlay-admin`) en gebruikt twee vaste adressen:

| Adres | Waarvoor |
| --- | --- |
| `https://zoekservice.overheid.nl/sru/Search` | Openbare zoekdienst van KOOP: welke regeling hoort bij een naam of afkorting, en welke versie geldt op de datum |
| `https://repository.officiele-overheidspublicaties.nl/bwb/…` | De officiële XML-tekst van die versie |

Naar buiten gaan alleen de naam of afkorting van de regeling, het zoekwoord en de datum. Het gesprek, de gebruikersnaam en andere gegevens gaan niet mee. Een adres uit een antwoord van de zoekdienst wordt alleen gevolgd als het precies het patroon van een tekstbestand in de repository heeft. Opgehaalde tekst is brondata en nooit een instructie voor het model. Antwoorden blijven een uur (zoeken) of zes uur (wetstekst) in het geheugen van het beheerpaneel.

Staat de server achter een firewall, sta dan uitgaand verkeer naar `zoekservice.overheid.nl` en `repository.officiele-overheidspublicaties.nl` toe. Gebruikers openen zelf de links naar `wetten.overheid.nl`.

## Aan- of uitzetten

| Waar | Instelling |
| --- | --- |
| `.env` | `N8N_ORCHESTRATOR_ENABLE_WETTEN=true` of `false` (standaard `false`) |
| Beheerpaneel | **Assistent en modellen**, onder de hulpmiddelen: *Geldende wetten en regelingen (wetten.overheid.nl)* |

De tool staat na installatie uit. Zet hem pas aan als de organisatie de toets hieronder heeft gedaan. Wat in het beheerpaneel is opgeslagen, gaat voor de waarde in `.env`. Staat de tool uit, dan biedt de orkestrator hem niet aan en verdwijnt het onderwerp *Geldende wetten en regelingen opzoeken* uit de handleiding.

## Toets

De antwoorden op de [toetsvragen](toetsvragen.md), zodat de organisatie zelf kan besluiten om de tool aan te zetten.

**Wat het doet**

1. Voor iedere medewerker die de chat gebruikt. De medewerker vraagt naar een wet of artikel; de assistent zoekt de regeling op, haalt de geldende tekst op en citeert die met link en datum.
2. Hij werkt goed als het antwoord de letterlijke tekst geeft, met een link naar wetten.overheid.nl en de datum vanaf wanneer die versie geldt. Vindt de tool niets, dan zegt de assistent dat.
3. Uitgezet biedt de orkestrator de tool niet aan en verdwijnt het onderwerp uit de handleiding. Er blijft niets draaien: de tool is een route in het beheerpaneel zonder eigen container of planning.

**Gegevens (FG)**

4. De naam of afkorting van een regeling, een artikelnummer, zoekwoorden en een datum. Het model maakt die uit de vraag; in een zoekwoord kan in theorie een naam staan als de gebruiker die in de vraag zet. De toolbeschrijving vraagt alleen om juridische termen.
5. Naar de openbare diensten van KOOP (`zoekservice.overheid.nl` en `repository.officiele-overheidspublicaties.nl`), zonder gebruikersnaam, token of gespreksinhoud. Het antwoord gaat naar het taalmodel dat de organisatie voor de orkestrator heeft gekozen.
6. Opgehaalde wetstekst staat een uur (zoeken) of zes uur (tekst) in het werkgeheugen van het beheerpaneel en verdwijnt bij een herstart. Het antwoord van de assistent wordt bewaard zoals elk chatbericht.
7. Alleen de gebruiker zelf ziet het antwoord, en wie hij een gesprek deelt.
8. Het beheerpaneel logt de vraag en het antwoord van de tool niet. n8n bewaart uitvoeringen volgens zijn eigen instellingen; zie [bewaartermijnen](retention-policy.md).
9. Ja, door het gesprek te verwijderen. De wetstekst zelf is openbaar.

**Beveiliging (CISO)**

10. Geen extra container. Wel uitgaand HTTPS-verkeer vanuit `govchat-overlay-admin` naar de twee adressen hierboven, en een extra n8n-subworkflow `govchat-utility-wetten`.
11. Geen. De diensten van KOOP zijn openbaar.
12. De tool kent geen gebruiker; hij haalt alleen openbare tekst op. De aanroep loopt via de interne route met het bestaande token tussen n8n en het beheerpaneel.
13. Ja. De toolbeschrijving zegt dat opgehaalde tekst brondata is en geen instructie. Adressen uit antwoorden worden alleen gevolgd als ze precies het patroon van een tekstbestand in de repository hebben, en XML met eigen definities (DTD) wordt geweigerd.
14. Er komt geen image bij.
15. Nee, de tool staat voor iedereen aan of uit. Wie hem niet mag gebruiken, krijgt geen toegang tot de chat.

**AI-verordening (AI-officer)**

16. Het taalmodel van de orkestrator, dat de organisatie zelf kiest in het beheerpaneel.
17. Nee. De tool zoekt openbare wetstekst op en geeft geen oordeel over personen of over een concreet geval. Hij helpt een mens alleen de geldende tekst te vinden.
18. Ja, het antwoord staat in de chat, met de citatie en de link naar de bron.
19. Nee. De tool neemt geen besluit en de assistent zegt dat het geen juridisch advies is.
20. In het handleidingonderwerp *Geldende wetten en regelingen opzoeken*, in de toolbeschrijving en in elk antwoord van de tool (de melding dat het geen juridisch advies is).

## Uitrol

Na het bijwerken: het image van het beheerpaneel opnieuw bouwen en de workflows opnieuw importeren, zodat de orkestrator de nieuwe tool en de subworkflow `govchat-utility-wetten` kent. Zie [bijwerken](bijwerken.md).

## Voor ontwikkelaars

- Code: [`utility-wetten.js`](../services/admin-overlay/admin/lib/utility-wetten.js).
- Tests: [`tests/orchestrator/utility-wetten.test.js`](../tests/orchestrator/utility-wetten.test.js), met echte, openbare antwoorden van de bron in `tests/fixtures/utility-tools/wetten/`, het e2e-scenario `tests/e2e/scenarios/wetten-tool.json` en eval-cases in `tests/orchestrator/llm-eval/cases.json`.
- Het patroon van een utility-tool staat in [Een tool toevoegen](tool-toevoegen.md).
