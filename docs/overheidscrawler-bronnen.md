# Openbare bronnen voor de crawler

Medewerkers vragen in de chat bijvoorbeeld *valt deze toepassing onder de AI-verordening?* Zonder bron antwoordt
het model uit zijn algemene kennis. De overheid heeft voor zulke onderwerpen openbare kennisbronnen. Staan die in
de kennisbank, dan antwoordt de chat met verwijzingen naar de officiële tekst.

De crawler in **GovChat Admin → Overheidscrawler** zet websites in de kennisbank. Het blok **Voorgestelde openbare
bronnen** helpt daarbij: het toont bronnen waarvan al is nagegaan wie ze bijhoudt en of hergebruik mag, en voegt
er een met één klik toe.

## Wat de beheerder ziet

Per voorgestelde bron:

- de naam en een korte omschrijving;
- het adres waar de crawler begint;
- wie de bron bijhoudt;
- de licentie of het hergebruikbeleid, met een link naar de voorwaarden;
- de datum waarop dat is gecontroleerd;
- hoe vaak en hoe ver de crawler gaat.

**Toevoegen aan de bronnen** zet de bron in de lijst met toegestane bronnen en slaat de crawlerinstellingen op.
De knop toont daarna **Toegevoegd**. Standaard staat er niets aan: de crawler bezoekt een voorgestelde bron pas als
je hem toevoegt, en alleen als de crawler zelf aan staat.

Een toegevoegde bron gedraagt zich als elke andere bron. Je kunt hem daarna aanpassen, uitzetten of verwijderen in
**Allowlist bronnen**. Het id begint met `voorstel-`, zodat hij geen eigen bron overschrijft.

## Kopie, geen vervanging

De kennisbank is een kopie van de bron op het moment van crawlen. De bron zelf blijft leidend. De crawler bezoekt
een voorgestelde bron standaard eens per week, volgt `robots.txt` en blijft binnen het domein en het pad van de bron.
Controleer bij twijfel het antwoord in de bron; de chat geeft de link mee.

## De lijst aanpassen

Voorrang: lijst in het beheerpaneel → `GOVCHAT_CRAWLER_SUGGESTIONS` → de lijst die GovChat meelevert.

- **Uit de lijst halen** verwijdert een voorstel. Een bron die je al had toegevoegd, blijft staan.
- **Eigen voorstel toevoegen** zet een bron van je eigen organisatie of sector in de lijst, met naam, adres,
  beheerder en hergebruikbeleid. De datum van vandaag wordt de controledatum.
- **Standaardlijst terugzetten** verwijdert de aangepaste lijst; dan geldt weer `GOVCHAT_CRAWLER_SUGGESTIONS` of de
  meegeleverde lijst.

`GOVCHAT_CRAWLER_SUGGESTIONS` op de service `govchat-overlay-admin` vervangt de meegeleverde lijst door een eigen
JSON-lijst, bijvoorbeeld voor alle servers van een organisatie tegelijk. `'[]'` verbergt het blok. Per voorstel:

| Veld | Verplicht | Betekenis |
| --- | --- | --- |
| `id` | ja | Kleine letters, cijfers en streepjes, uniek in de lijst |
| `name` | ja | Naam van de bron |
| `description` | nee | Korte omschrijving |
| `start_url` | ja | Adres waar de crawler begint (`https://` of `http://`) |
| `allowed_domains` | nee | Domeinen die de crawler mag bezoeken; standaard het domein van `start_url` |
| `allowed_path_prefixes` | nee | Paden binnen het domein, zoals `/nl/algoritmekader`; standaard `/` |
| `sitemap_urls` | nee | Sitemaps van de bron |
| `maintainer` | ja | Wie de bron bijhoudt |
| `license` | ja | Licentie of hergebruikbeleid, in gewone woorden |
| `license_url` | nee | Link naar de voorwaarden |
| `checked_on` | ja | Datum van de controle, als `2026-12-16` |
| `interval_minutes` | nee | Hoe vaak de crawler komt; standaard `10080` (een week) |
| `max_pages` | nee | Hoeveel pagina's per run; standaard `200` |
| `max_depth` | nee | Hoe diep de crawler links volgt; standaard `4` |

Een ongeldige lijst wordt niet stil vervangen: het beheerpaneel meldt wat er mis is.

## Meegeleverde bronnen

| Bron | Beheerder | Hergebruik | Gecontroleerd |
| --- | --- | --- | --- |
| [Algoritmekader](https://algoritmes.overheid.nl/nl/algoritmekader): vereisten en maatregelen per fase, uitleg over de AI-verordening en over generatieve AI | Ministerie van BZK | De tekst van de website mag worden hergebruikt; afbeeldingen en documenten met een eigen vermelding vallen daarbuiten ([voorwaarden](https://algoritmes.overheid.nl/nl/footer/copyright)) | 16 december 2026 |

De crawler leest de website en niet de bronbestanden in de GitHub-repository `MinBZK/Algoritmekader`, zodat de
kennisbank de versie volgt die BZK publiceert.

**Nog niet opgenomen: Woo-Wijzer.** Het Adviescollege Openbaarheid en Informatiehuishouding (ACOI) bundelt in de
Woo-Wijzer werkwijzers, tipsheets en jurisprudentie over de Woo. Het adres en het hergebruikbeleid zijn nog niet
nagegaan; de bron komt in de lijst zodra dat is gebeurd. Tot die tijd kun je hem zelf toevoegen als eigen voorstel.

Een bron toevoegen aan de meegeleverde lijst: zet hem in
[`crawler-suggested-sources.json`](../services/admin-overlay/admin/defaults/crawler-suggested-sources.json), met
de controledatum, en noem in de pull request waar je het hergebruikbeleid hebt gevonden.

## Techniek

- De lijst staat privé in `overlay/data/private/crawler-suggestions.json` als een beheerder hem aanpast. Er wordt
  niets gepubliceerd: alleen het beheerpaneel leest de lijst, via `GET`, `POST` en `DELETE /api/crawler/suggestions`.
- Toevoegen gebruikt de gewone opslag van de crawlerinstellingen (`POST /api/crawler/config`).
- Tests: [`tests/crawler-suggestions.test.js`](../tests/crawler-suggestions.test.js).
