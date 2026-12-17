# Versimpelaar

Herschrijft een tekst of document naar taalniveau B1 of B2, met behoud van betekenis en vaste termen.

Versie 1.0.1, werkt met GovChat-NL >=2026.10.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

## Use case

**Voor wie.** Medewerkers die brieven, webteksten of besluiten begrijpelijker willen maken voor inwoners.

**Wat het doet.** De app herschrijft een geplakte tekst of één document naar taalniveau B1 of B2. Vaste termen die de gebruiker opgeeft, blijven letterlijk staan. Na het herschrijven volgt een automatische controle per tekstdeel.

**Stappen.**

1. Open Apps → Versimpelaar en kies B1 of B2.
2. Plak tekst of upload één document en controleer de uitgelezen tekst.
3. Geef eventueel woorden op die niet mogen veranderen.
4. Kies Vereenvoudigen en vergelijk bron en resultaat naast elkaar.
5. Kopieer het resultaat na eigen controle.

**Wanneer werkt het goed.** De betekenis, bedragen, datums en opgegeven termen zijn gelijk gebleven, de aandachtspunten zijn leeg of verklaarbaar, en de tekst leest op het gekozen niveau.

## Waar gaat de data heen

De tekst gaat via LiteLLM naar het taalmodel dat de organisatie heeft ingesteld (`VERSIMPELAAR_MODEL`, standaard `govchat-versimpelaar`). De orkestratortool loopt via n8n. Er gaat niets naar andere externe diensten. Resultaten blijven 30 dagen op de server voor het eigen account; uitgelezen uploadtekst 24 uur.

## Check op privacy, beveiliging en de AI Act

Korte antwoorden, zodat elke organisatie zelf kan besluiten. Dit vervangt geen DPIA.

### Privacy

- **Verwerkt het persoonsgegevens?** Alleen als de gebruiker ze in de tekst zet. De app vraagt daar niet om.
- **Waar staat de data?** In de datamap van GovChat Admin, per account, met een bewaartermijn. De aanbieder van het taalmodel kan eigen logboeken hebben; dat regelt de beheerder in het contract.

### Beveiliging

- **Kan tekst in een document het model sturen?** De tekst is voor het model alleen gegevens; opdrachten in de tekst worden herschreven, niet uitgevoerd.
- **Wie kan het resultaat zien?** Alleen de gebruiker zelf. Het beheerpaneel toont geen inhoud.

### AI Act

- **Welke risicoklasse?** Geen hoog risico: het is een schrijfhulp en neemt geen besluiten over personen.
- **Transparantie?** De app zegt dat de tekst door AI is herschreven en vraagt de gebruiker het resultaat zelf te controleren.

## Toets

Antwoorden op de [toetsvragen](../../docs/toetsvragen.md), met hetzelfde nummer. Ze helpen bij de toets door de FG, de CISO en de AI-officer, maar vervangen die niet.

### Wat het doet

1. Medewerkers die brieven, webteksten of besluiten begrijpelijker willen maken. Ze plakken een tekst of uploaden één document, kiezen B1 of B2, geven eventueel vaste termen op en vergelijken bron en resultaat naast elkaar. In de chat kan de assistent de Versimpelaar ook als hulpmiddel gebruiken.
2. Als betekenis, bedragen, datums en opgegeven termen gelijk zijn gebleven en de aandachtspunten leeg of verklaarbaar zijn. De app toont per tekstdeel de uitkomst van de automatische controle.
3. De app verdwijnt uit het menu, `/api/versimpelaar` geeft 404, en n8n-bootstrap publiceert de workflow `govchat-versimpelaar-b1-litellm` niet en haalt de tool uit de assistent. Opgeslagen resultaten blijven tot hun bewaartermijn op de server staan.

### Gegevens (FG)

4. De tekst die de gebruiker invoert. Daar kunnen persoonsgegevens en ook bijzondere persoonsgegevens in staan als de gebruiker die meegeeft; de app vraagt er niet om.
5. Via LiteLLM naar het taalmodel dat de organisatie instelt (`VERSIMPELAAR_MODEL`, standaard `govchat-versimpelaar`). De tool in de chat loopt via n8n op de eigen server. Geen andere externe diensten.
6. Afgeronde resultaten 30 dagen per account (`VERSIMPELAAR_RETENTION_DAYS`), uitgelezen uploadtekst 24 uur, in de datamap van GovChat Admin. De beheerder stelt de termijn in via `.env` of GovChat Admin → Versimpelaar.
7. Alleen de gebruiker zelf. Het beheerpaneel toont geen inhoud. Wie technisch bij het volume van de adminservice kan, kan de bestanden lezen.
8. Het logboek van de adminservice bevat geen teksten. De aanbieder van het taalmodel kan eigen logboeken hebben; dat regelt de organisatie in het contract.
9. Ja, onder *Mijn teksten* kan de gebruiker een resultaat na bevestiging verwijderen.

### Beveiliging (CISO)

10. Geen extra container: de app draait in GovChat Admin. Voor de tool in de chat zijn n8n en de bridge nodig (profiel `orkestrator`). Verkeer naar buiten loopt alleen via LiteLLM.
11. Geen eigen geheimen; de adminservice gebruikt de LiteLLM-sleutel uit `.env`.
12. Uit de sessie van LibreChat, gecontroleerd door de adminservice. Het taalmodel kan de gebruiker niet invullen.
13. Ja. De tekst is voor het model gegevens: opdrachten in de tekst worden herschreven, niet uitgevoerd.
14. De images in `docker-compose.yml` staan vast op een versie; zie de image-pins daar.
15. Ja, met [toegang tot apps](../../docs/toegang-tot-apps.md).

### AI-verordening (AI-officer)

16. Het model in LiteLLM met de naam uit `VERSIMPELAAR_MODEL`; de organisatie kiest zelf welk model daarachter zit.
17. Nee. Het is een schrijfhulp: de medewerker beslist of en hoe de tekst wordt gebruikt.
18. Ja. De app zegt dat de tekst door AI is herschreven en vraagt de gebruiker het resultaat te controleren.
19. Nee, ze ondersteunt alleen de medewerker die de tekst schrijft.
20. In de app (de melding boven het resultaat en *Wat heeft de AI aangepast?*) en in de handleiding: AI kan informatie weglaten, toevoegen of de betekenis veranderen, en de controle is geen bewijs van een officieel B1-niveau.

## Beheer

**Functioneel beheerder.** Taalniveau-uitleg, standaard vaste termen en limieten in GovChat Admin → Versimpelaar. Zie docs/versimpelaar.md.

**Technisch beheerder.** Profiel `govchat-admin` (GovChat Admin) en, voor de tool in de chat, `orkestrator`. Een model `govchat-versimpelaar` in LiteLLM.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/versimpelaar/testgegevens/brief.txt`.

Tests van de functionaliteit zelf: `tests/versimpelaar/core.test.js`, `tests/versimpelaar/service.test.js`, `tests/versimpelaar/routes.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
