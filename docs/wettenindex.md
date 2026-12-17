# Wettenindex: wetsartikelen vinden zonder de wet te kennen

Dit document is voor beheerders. Het beschrijft de wettenindex, een uitbreiding van de [wettentool](wetten-opzoeken.md) waarmee de assistent ook artikelen vindt als de gebruiker niet weet in welke wet iets staat.

## Wat het doet

Met alleen de wettentool moet de gebruiker of het model de wet al kennen: *Wat zegt artikel 6:7 van de Awb?* werkt, *Binnen welke termijn moet iemand bezwaar maken?* niet. De zoekdienst van KOOP zoekt alleen op titels en metadata, niet in de tekst van artikelen.

De wettenindex vult dat gat. Een aparte dienst, `wetten-index`, haalt elke nacht de geldende tekst van alle wetten, rijkswetten en AMvB's op uit het Basiswettenbestand en slaat die per artikel op in Qdrant. De wettentool krijgt er een actie bij:

| Actie | Voorbeeld | Resultaat |
| --- | --- | --- |
| `discover` | `{"action":"discover","query":"termijn voor bezwaar tegen een besluit"}` | Hooguit tien artikelen uit de hele wetgeving die bij de vraag passen, met wet, artikelnummer, een kort fragment en een link |

Daarna haalt de assistent elk artikel dat hij wil noemen op met de actie `article`, en citeert hij alleen die opgehaalde tekst. **De index wijst alleen aan; het citaat komt altijd live uit de officiële bron.** Zo kan een verouderde of verkeerd geknipte tekst in de index nooit in een antwoord belanden. Past geen enkel artikel, dan zegt de assistent dat.

De index zoekt op twee manieren tegelijk:

- **op woorden**: artikelen waarin de zoekwoorden voorkomen, gewogen naar hoe zeldzaam een woord is (BM25);
- **op betekenis**: artikelen die over hetzelfde gaan, ook als ze andere woorden gebruiken. Daarvoor maakt een embeddingmodel van elk artikel een vector.

De twee ranglijsten worden samengevoegd (reciprocal rank fusion). Zonder embeddingmodel zoekt de index alleen op woorden.

## Aanzetten

De wettenindex staat na installatie uit. Er zijn twee stappen.

**1. De dienst starten.** Zorg dat in LiteLLM een embeddingmodel staat (standaard `govchat-embedding`; zie de tabel hieronder). Voeg dan het profiel `wetten-index` toe aan `COMPOSE_PROFILES` in `.env`, bijvoorbeeld `COMPOSE_PROFILES=volledig,wetten-index`, en start de stack. Het profiel start Qdrant mee als dat nog niet draait. Het zit bewust niet in `volledig`. De eerste opbouw duurt enkele uren (zie hieronder); de dienst houdt de index daarna elke nacht bij en haalt alleen gewijzigde regelingen opnieuw op.

**2. De actie aanzetten.**

| Waar | Instelling |
| --- | --- |
| `.env` | `N8N_ORCHESTRATOR_ENABLE_WETTEN_INDEX=true` of `false` (standaard `false`) |
| Beheerpaneel | **Assistent en modellen**, onder de hulpmiddelen: *Wetten: ook zoeken op betekenis in de wettenindex* |

Wat in het beheerpaneel is opgeslagen, gaat voor de waarde in `.env`. De wettentool zelf (`N8N_ORCHESTRATOR_ENABLE_WETTEN`) moet ook aan staan. Staat de actie uit, of is de index nog leeg, dan krijgt de assistent een foutmelding (`INDEX_DISABLED` of `INDEX_UNAVAILABLE`) en valt hij terug op `search` en `find`.

### Instellingen van de dienst

Deze waarden staan alleen in `.env`, omdat ze bij het starten van de container gelden.

| Variabele | Standaard | Betekenis |
| --- | --- | --- |
| `WETTEN_INDEX_EMBEDDING_MODEL` | `govchat-embedding` | Het embeddingmodel in LiteLLM. Leeg: alleen zoeken op woorden. Kies je een ander model, dan bouwt de dienst de index de volgende nacht opnieuw op |
| `WETTEN_INDEX_TYPES` | `wet,rijkswet,AMvB` | Welke soorten regelingen in de index komen. Mogelijk zijn ook `ministeriele-regeling`, `KB`, `zbo`, `beleidsregel`, `circulaire`, `pbo` en `reglement`; vooral ministeriële regelingen maken de index veel groter |
| `WETTEN_INDEX_INTERVAL_HOURS` | `24` | Hoe vaak de dienst de index bijwerkt |
| `WETTEN_INDEX_PAUSE_SECONDS` | `0.5` | Pauze tussen twee downloads, om de diensten van KOOP te ontzien |
| `WETTEN_INDEX_MAX_LAWS_PER_RUN` | `0` | Hooguit zoveel regelingen per ronde ophalen (`0` is geen grens). De rest volgt de volgende ronde |
| `WETTEN_INDEX_QDRANT_API_KEY` | de waarde van `OBV_QDRANT_API_KEY` | Sleutel van Qdrant, als die er een heeft |
| `GOVCHAT_WETTEN_INDEX_IMAGE` | leeg | Een image uit CI in plaats van lokaal bouwen; zie [images uit CI](images-uit-ci.md) |

Het beheerpaneel gebruikt dezelfde `WETTEN_INDEX_EMBEDDING_MODEL`, zodat een zoekvraag met hetzelfde model wordt omgezet als de artikelen.

## Kosten en ruimte

Gemeten bij de opbouw van de index met `wet,rijkswet,AMvB` op 17 december 2026 (3.537 geldende regelingen):

- **Omvang**: bijna 99.000 stukken tekst (artikelen, lange artikelen in delen van hooguit 1.500 tekens), gemiddeld ruim 700 tekens.
- **Eerste opbouw**: één à twee uur zonder embeddings, vooral door de pauze tussen downloads; met embeddings langer, afhankelijk van het model. Daarna haalt de dienst alleen gewijzigde regelingen op, meestal enkele tientallen per nacht en rond 1 januari en 1 juli een paar honderd.
- **Embeddings**: de eerste opbouw kost grofweg 20 tot 25 miljoen tokens. Bij een klein embeddingmodel is dat minder dan een euro, bij een groot model enkele euro's. Bijwerken kost daarna een fractie daarvan. Een zoekvraag kost een paar tokens.
- **Opslag in Qdrant**: zonder embeddings ongeveer 200 MB. Met embeddings komt daar per 1.000 dimensies ongeveer 0,4 GB bij.
- **Geheugen**: de dienst zelf gebruikt hooguit 512 MB.

## Hoe goed het werkt

In `tests/wetten-eval/vragen.json` staat een testset van verzonnen vragen zoals een medewerker van een gemeente, provincie of waterschap die stelt, met per vraag de artikelen die het antwoord bevatten. Elk verwacht artikel is nagelezen in de geldende tekst. De set bevat ook vragen waarop de wet geen antwoord heeft (een APV, rechtspraak, een wetsvoorstel), om te zien of de assistent dan eerlijk zegt dat hij niets vond.

Het meetscript vraagt voor elke vraag de tien beste artikelen op en telt hoe vaak een verwacht artikel daarbij zit:

```sh
node tests/wetten-eval/run.js            # de index (Qdrant op localhost:6333)
node tests/wetten-eval/run.js --baseline # ter vergelijking: de bestaande actie search
```

**Uitkomst op 17 december 2026** (96 vragen, index op alleen woorden, zonder embeddingmodel):

| Maat | Bestaande actie `search` | Wettenindex, alleen woorden |
| --- | --- | --- |
| Juiste artikel op plek 1 | 0% | 18% |
| Juiste artikel in de eerste 5 | 0% | 36% |
| Juiste artikel in de eerste 10 | 0% | 47% |
| Juiste wet in de eerste 5 | 0% | 65% |
| Juiste wet in de eerste 10 | 0% | 76% |

De bestaande actie `search` zoekt alleen op titels en vindt bij een vraag in gewone taal niets. De index op alleen woorden vindt bij ongeveer de helft van de vragen het juiste artikel in de eerste tien, en bij driekwart de juiste wet. Daarna kan de assistent met `find` en `article` verder zoeken in die wet. Het zwakst zijn vragen waarin andere woorden staan dan in de wet (bijvoorbeeld privacy tegenover *persoonsgegevens*); juist daar helpt zoeken op betekenis. Die meting volgt zodra de index met een embeddingmodel is opgebouwd: draai dan het meetscript opnieuw en zet de uitkomst in deze tabel.

De testset is een begin. Hij wordt beter als juristen van de eigen organisatie hem nalopen en aanvullen tot 150 à 300 vragen. Voeg vragen toe in hetzelfde formaat; gebruik nooit echte vragen van inwoners of medewerkers.

## Toets

De antwoorden op de [toetsvragen](toetsvragen.md). Ze gelden bovenop de toets van de [wettentool](wetten-opzoeken.md#toets).

**Wat het doet**

1. Voor iedere medewerker die de chat gebruikt. De medewerker stelt een juridische vraag zonder de wet te noemen; de assistent zoekt in de index welke artikelen erover gaan, haalt de geldende tekst van die artikelen op en citeert die met link en datum.
2. Hij werkt goed als het antwoord een artikel noemt dat echt over de vraag gaat, met de letterlijke tekst en een link. De meting hierboven laat zien hoe vaak het juiste artikel bij de eerste vijf of tien zit. Vindt de index niets passends, dan zegt de assistent dat.
3. Zet je de actie uit, dan valt de assistent terug op zoeken op titel. De dienst `wetten-index` en de collectie in Qdrant blijven bestaan tot je het profiel weghaalt en de collectie `wetten_artikelen` verwijdert.

**Gegevens (FG)**

4. In de index staat alleen openbare wetstekst. Bij een vraag gaat een zoekzin naar Qdrant en, als er een embeddingmodel is, naar dat model via LiteLLM. Het model maakt die zoekzin uit de vraag; de toolbeschrijving vraagt om juridische termen zonder persoonsgegevens, maar een gebruiker kan er in theorie een naam in zetten.
5. Qdrant en LiteLLM draaien op de eigen server. LiteLLM stuurt de zoekzin door naar de aanbieder van het embeddingmodel die de organisatie heeft gekozen. De dienst `wetten-index` haalt wetstekst op bij KOOP en stuurt daar niets heen behalve de zoekvraag naar regelingen die vandaag gelden.
6. De index bewaart alleen wetstekst. Zoekzinnen worden niet bewaard.
7. Niet van toepassing: de index bevat geen gegevens van gebruikers.
8. Het beheerpaneel logt zoekzinnen niet. De dienst `wetten-index` logt per ronde alleen aantallen (opgehaald, ongewijzigd, verwijderd, mislukt) en BWB-id's van regelingen die niet lukten.
9. Ja, door het gesprek te verwijderen. In de index staat niets van de gebruiker.

**Beveiliging (CISO)**

10. Een extra container, `wetten-index`, alleen met het profiel. Die heeft uitgaand HTTPS-verkeer naar `zoekservice.overheid.nl` en `repository.officiele-overheidspublicaties.nl`, en intern verkeer naar Qdrant en LiteLLM. Hij draait als gewone gebruiker, met een alleen-lezen bestandssysteem, zonder extra rechten en met een geheugengrens.
11. De sleutel van LiteLLM en eventueel die van Qdrant, allebei in `.env`.
12. De index kent geen gebruiker. De zoekvraag loopt via de bestaande interne route met het token tussen n8n en het beheerpaneel.
13. Ja. Wetstekst is brondata. De assistent mag een fragment uit de index niet citeren en moet het artikel eerst live ophalen; XML met eigen definities (DTD) wordt geweigerd en de dienst volgt alleen adressen met precies het patroon van een tekstbestand in de repository van KOOP.
14. Ja. Het image bouwt op hetzelfde vastgepinde Python-image als de andere diensten, zonder extra pakketten, en CI scant het.
15. Nee, de actie staat voor iedereen aan of uit, net als de wettentool.

**AI-verordening (AI-officer)**

16. Het embeddingmodel dat de beheerder in `WETTEN_INDEX_EMBEDDING_MODEL` kiest, en het taalmodel van de orkestrator.
17. Nee. De index zoekt openbare wetstekst en geeft geen oordeel over personen of over een concreet geval.
18. Ja. Het antwoord staat in de chat, met de citatie en de link naar de bron.
19. Nee. De assistent neemt geen besluit en zegt dat het geen juridisch advies is.
20. In het handleidingonderwerp *Geldende wetten en regelingen opzoeken*, in de toolbeschrijving en in elk antwoord van de tool.

## Uitrol

Na het bijwerken: het image van het beheerpaneel opnieuw bouwen en de workflows opnieuw importeren, zodat de orkestrator de nieuwe actie kent. Wie de index wil gebruiken, zet daarna het profiel en de instelling aan zoals hierboven. Zonder die stappen verandert er niets. Zie [bijwerken](bijwerken.md).

## Voor ontwikkelaars

- Dienst: [`services/wetten-index/wetten_index.py`](../services/wetten-index/wetten_index.py), alleen de standaardbibliotheek van Python. `python wetten_index.py once` doet één ronde.
- Zoeken: [`wetten-index.js`](../services/admin-overlay/admin/lib/wetten-index.js) in het beheerpaneel. Woorden worden in Python en JavaScript op precies dezelfde manier geknipt en genummerd; [`tests/test_wetten_index.py`](../tests/test_wetten_index.py) bewaakt dat.
- Tests: [`tests/test_wetten_index.py`](../tests/test_wetten_index.py), [`tests/orchestrator/utility-wetten-index.test.js`](../tests/orchestrator/utility-wetten-index.test.js), het e2e-scenario `tests/e2e/scenarios/wetten-discover.json` en eval-cases in `tests/orchestrator/llm-eval/cases.json`.
- Meten: [`tests/wetten-eval/`](../tests/wetten-eval/).
