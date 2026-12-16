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

Een regeling mag worden aangeduid met de officiële afkorting (Woo, Awb), de titel of het BWB-id (zoals `BWBR0045754`). Met `date` (`JJJJ-MM-DD`) vraagt de assistent de tekst op die op een eerdere of latere datum gold. Zonder datum geldt vandaag, in de standaardtijdzone van de assistent.

Elk antwoord bevat een link naar wetten.overheid.nl, de datum vanaf wanneer deze versie geldt en de melding dat dit geen juridisch advies is. Vindt de tool een artikel of regeling niet, dan geeft hij een foutmelding. De toolbeschrijving vraagt de assistent dan om dat eerlijk te zeggen en geen tekst te verzinnen.

## Grenzen

- **Geen juridisch advies.** De assistent citeert en legt uit, maar beoordeelt niet of iets in een concreet geval mag. De handleiding en de toolbeschrijving zeggen dat ook.
- **Alleen het Basiswettenbestand.** Gemeentelijke en provinciale verordeningen, rechtspraak, beleidsregels en wetsvoorstellen zitten er niet in.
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
| `.env` | `N8N_ORCHESTRATOR_ENABLE_WETTEN=true` of `false` (standaard `true`) |
| Beheerpaneel | **Assistent en modellen**, onder de hulpmiddelen: *Geldende wetten en regelingen (wetten.overheid.nl)* |

Wat in het beheerpaneel is opgeslagen, gaat voor de waarde in `.env`. Staat de tool uit, dan biedt de orkestrator hem niet aan en verdwijnt het onderwerp *Geldende wetten en regelingen opzoeken* uit de handleiding.

## Uitrol

Na het bijwerken: het image van het beheerpaneel opnieuw bouwen en de workflows opnieuw importeren, zodat de orkestrator de nieuwe tool en de subworkflow `govchat-utility-wetten` kent. Zie [bijwerken](bijwerken.md).

## Voor ontwikkelaars

- Code: [`utility-wetten.js`](../services/admin-overlay/admin/lib/utility-wetten.js).
- Tests: [`tests/orchestrator/utility-wetten.test.js`](../tests/orchestrator/utility-wetten.test.js), met echte, openbare antwoorden van de bron in `tests/fixtures/utility-tools/wetten/`, het e2e-scenario `tests/e2e/scenarios/wetten-tool.json` en eval-cases in `tests/orchestrator/llm-eval/cases.json`.
- Het patroon van een utility-tool staat in [Een tool toevoegen](tool-toevoegen.md).
