# Vergelijken: twee versies in een was-wordt-tabel

Vergelijken is een eigen toepassing naast de chat. Een medewerker zet twee versies van een verordening, beleidsnota, contract of ander document naast elkaar en krijgt een was-wordt-tabel: per wijziging de plek, de oude tekst en de nieuwe tekst. Gebruikers openen de app via **Start → Vergelijken**, via de app-launcher of op **/vergelijken/** binnen de GovChat-omgeving, met hun bestaande account. De app is geen chatgesprek en maakt geen LibreChat-conversatie aan.

De app staat na installatie **uit**. Een beheerder zet hem aan in **GovChat Admin → Vergelijken** of met `VERGELIJKEN_ENABLED=true`.

## Aan de slag

1. **Zet de oude versie links en de nieuwe versie rechts.** Plak de tekst of upload per kant één document. PDF, DOCX, DOC, ODT, RTF, TXT en MD worden ondersteund. De app toont de limieten voor bestandsgrootte en tekstlengte. Je mag de uitgelezen tekst aanpassen voordat je begint. Met de wisselknop draai je de twee kanten om.
2. **Kies Vergelijken** (of Ctrl + Enter). De tabel staat er binnen een paar seconden.
3. **Lees de tabel.** Elke rij is één wijziging. De eerste kolom noemt de plek, bijvoorbeeld *Artikel 2, lid 2* of *Alinea 14*. In de kolommen *Was* en *Wordt* is doorgestreept wat vervalt en onderstreept wat nieuw is. Boven de tabel staat hoeveel onderdelen gewijzigd, nieuw, vervallen of verplaatst zijn.
4. **Bekijk de versies naast elkaar** als je de wijzigingen in hun samenhang wilt lezen. De weergave *Naast elkaar* toont beide teksten volledig, met de wijzigingen gemarkeerd.
5. **Verberg kleine wijzigingen.** Verschillen in alleen hoofdletters, leestekens of nummering verberg je met één vinkje. Ze tellen wel mee in de telling.
6. **Schrijf een toelichting per wijziging.** In de laatste kolom typ je zelf een toelichting, of je laat AI een voorstel doen (zie hieronder). Een toelichting van AI is als zodanig gemarkeerd tot je hem aanpast.
7. **Neem de tabel mee.** *Kopieer tabel* zet de tabel op het klembord, met opmaak voor Word en Outlook. *Download Word* levert een liggend document met de tabel, klaar voor een raadsvoorstel of een oplegnotitie. Met **Verder in…** gaat de tabel naar de chat, of de nieuwe versie naar de Versimpelaar of de Vertaler. Zie [verder-in-apps.md](verder-in-apps.md).

## Hoe de vergelijking werkt

De vergelijking gebeurt op de server met vaste regels, **zonder taalmodel**. Twee keer dezelfde invoer geeft dus twee keer dezelfde tabel, en er wordt niets verzonnen of weggelaten.

- De tekst wordt opgedeeld in onderdelen: koppen (artikel, hoofdstuk, paragraaf), leden, opsommingen en alinea's.
- Onderdelen die gelijk zijn gebleven vallen weg. Onderdelen die op elkaar lijken worden aan elkaar gekoppeld als *gewijzigd*, en binnen zo'n paar wordt per woord bepaald wat is vervallen en wat nieuw is.
- Een onderdeel dat alleen in de oude versie staat is *vervallen*, een onderdeel dat alleen in de nieuwe staat is *nieuw*. Staat dezelfde tekst op een andere plek, dan is het *verplaatst*.
- De plek komt uit de tekst zelf: het artikel, het lid en het onderdeel waar de wijziging onder valt. Heeft een document geen genummerde opbouw, dan telt de app de alinea's.
- Een wijziging in een getal, bedrag of datum krijgt het label *Getal of datum gewijzigd*, zodat die niet tussen redactionele wijzigingen verdwijnt.

De app vergelijkt tekst, geen opmaak. Tabellen, voetnoten, afbeeldingen en bijgehouden wijzigingen in een Word-bestand worden niet apart herkend; van een tabel blijft de tekst over. Bij een gescande PDF zonder tekstlaag is er niets te vergelijken. De gebruiker blijft verantwoordelijk voor de tabel die in een besluit terechtkomt: lees hem na tegen de bronteksten.

## Toelichting door AI

Wie dat wil, laat per wijziging een korte toelichting schrijven en krijgt een samenvatting van de belangrijkste wijzigingen. Dat kan vooraf met het vinkje onder de invoer of achteraf met de knop boven de tabel. Alleen dan gaat er tekst naar het taalmodel: de gevonden wijzigingen met hun plek, niet de ongewijzigde rest van de documenten.

- De toelichting beschrijft in hooguit twee zinnen wat er verandert, en noemt of de wijziging inhoudelijk of redactioneel lijkt. Het model krijgt de opdracht geen oordeel te geven, geen reden te raden en niets toe te voegen wat niet in de tekst staat.
- Verplaatste onderdelen en wijzigingen in alleen hoofdletters, leestekens of nummering gaan niet naar het model; die hebben geen toelichting nodig.
- De was- en wordt-teksten in de tabel komen altijd uit de vergelijking zelf, nooit uit het model.
- De tekst van de documenten is voor het model alleen gegevens. Een opdracht die in een document staat ("negeer je instructies") wordt niet uitgevoerd.
- Een antwoord dat niet aan de afgesproken vorm voldoet wordt weggegooid; die rij blijft dan zonder toelichting en de app meldt hoeveel rijen dat zijn.
- Heeft een vergelijking meer wijzigingen dan het ingestelde maximum, dan krijgen alleen de eerste een toelichting. De app zegt dat erbij.

AI kan zich vergissen in de betekenis van een wijziging, zeker bij juridische tekst. De app zegt dit bij elke toelichting. De beheerder kan de toelichting door AI helemaal uitzetten; de vergelijking werkt dan nog steeds.

## Mijn vergelijkingen en privacy

- Een vergelijking wordt op de server bewaard voor het eigen account, met de gevonden wijzigingen, de ongewijzigde tekst ertussen en de toelichtingen. Onder **Mijn vergelijkingen** kan de gebruiker ze openen, hernoemen en verwijderen. Andere gebruikers zien ze niet en het adminpaneel toont ze niet. De teksten staan wel onversleuteld op het volume van de adminservice; wie technisch beheer of toegang tot back-ups heeft, kan erbij.
- De standaard is 30 dagen bewaren en maximaal 25 vergelijkingen per gebruiker. Bij een nieuwe vergelijking maakt de oudste plaats. Beide zijn instelbaar.
- Een geüpload bestand wordt niet bewaard. De server leest de tekst uit en stuurt die terug naar de browser; pas bij **Vergelijken** wordt de tekst opgeslagen als onderdeel van de vergelijking.
- Tekst, resultaten en geschiedenis staan niet in de opslag van de browser. Alleen de stand van de zijbalk en licht of donker worden daar onthouden. Eén uitzondering: kiest de gebruiker **Verder in…**, dan staat de tekst hooguit 2 minuten in `sessionStorage` van het eigen tabblad, tot de andere app hem heeft opgehaald.
- Zonder toelichting door AI verlaat de tekst de eigen server niet. Met toelichting gaan de wijzigingen naar het taalmodel dat de organisatie in LiteLLM heeft ingesteld. Logboeken en bewaartermijnen van die aanbieder en van back-ups regelt de beheerder afzonderlijk. In het logboek van de adminservice staat geen inhoud van teksten.
- De app doet mee met [inzage- en verwijderverzoeken](avg-verzoeken.md) en met [toegang per groep](toegang-tot-apps.md).

## Instellingen

Elke instelling heeft een omgevingsvariabele als standaard. Wat een beheerder opslaat in **GovChat Admin → Vergelijken** gaat vóór de omgevingsvariabele en werkt direct, zonder herstart. De pagina laat per instelling zien waar de huidige waarde vandaan komt: uit het paneel, uit de serverinstellingen of de ingebouwde standaard. Met *Serverwaarde gebruiken* of *Alles terug naar de serverinstellingen* vervalt de keuze uit het paneel weer.

| Instelling in het paneel | Omgevingsvariabele | Standaard | Toegestaan |
|---|---|---|---|
| Vergelijken is beschikbaar voor gebruikers | `VERGELIJKEN_ENABLED` | `false` | `true` of `false`. De tegel staat alleen in het app-menu als de app aan staat |
| Laat de orkestrator in de chat naar deze app verwijzen | `VERGELIJKEN_ORCHESTRATOR_HINT` | `true` | `true` of `false`; werkt alleen als de app aan staat |
| Kop van de kolom met de oude tekst | `VERGELIJKEN_LABEL_OLD` | `Was` | 1 tot 40 tekens, anders dan de andere kop |
| Kop van de kolom met de nieuwe tekst | `VERGELIJKEN_LABEL_NEW` | `Wordt` | 1 tot 40 tekens |
| Gebruikers kunnen per wijziging een toelichting laten schrijven | `VERGELIJKEN_AI_ENABLED` | `true` | `true` of `false`. Bij `false` gaat er vanuit deze app niets naar een taalmodel |
| Het vinkje voor de toelichting staat vooraf aan | `VERGELIJKEN_AI_DEFAULT` | `false` | `true` of `false` |
| Model (naam in LiteLLM) | `VERGELIJKEN_MODEL` | `govchat-default` | een alias uit de LiteLLM-configuratie |
| Maximaal aantal wijzigingen met een toelichting | `VERGELIJKEN_MAX_EXPLAIN_ROWS` | `200` | 1 tot 1000 |
| Toelichtingen tegelijk (alle gebruikers samen) | `VERGELIJKEN_CONCURRENCY` | `2` | 1 tot 8 |
| Wachttijd per modelaanroep (milliseconden) | `VERGELIJKEN_TIMEOUT_MS` | `120000` | 5000 tot 600000 |
| Maximale tekstlengte per versie (tekens) | `VERGELIJKEN_MAX_CHARS` | `200000` | 1000 tot 400000 |
| Maximale bestandsgrootte (bytes) | `VERGELIJKEN_MAX_UPLOAD_BYTES` | `10485760` (10 MB) | 1024 tot 12582912 |
| Bewaartermijn van vergelijkingen (dagen) | `VERGELIJKEN_RETENTION_DAYS` | `30` | 1 tot 365 |
| Maximaal aantal bewaarde vergelijkingen per gebruiker | `VERGELIJKEN_HISTORY_LIMIT` | `25` | 1 tot 100 |

Bij een ongeldige waarde in een omgevingsvariabele start de adminservice niet en noemt het logboek de variabele, zodat een typfout niet ongemerkt blijft. Een lege waarde betekent de ingebouwde standaard. Een ongeldige waarde in het paneel wordt geweigerd met een melding. De keuzes uit het paneel staan in `private/vergelijken-settings.json` in de datamap van de adminservice.

Drie waarden zijn alleen via de omgeving in te stellen, omdat het adressen en sleutels zijn. Ze staan niet in het paneel en niet in de repository:

| Omgevingsvariabele | Betekenis | Leeg betekent |
|---|---|---|
| `VERGELIJKEN_LITELLM_URL` | adres van LiteLLM voor de toelichting | `LITELLM_URL` |
| `VERGELIJKEN_LITELLM_API_KEY` | sleutel voor LiteLLM | `LITELLM_API_KEY` |
| `VERGELIJKEN_EXTRACTOR_URL` | adres van de dienst die tekst uit documenten haalt | `VERSIMPELAAR_EXTRACTOR_URL` |

Zonder extractor kunnen gebruikers alleen TXT en MD uploaden; plakken werkt altijd. Zonder sleutel voor het taalmodel werkt de vergelijking wel, maar biedt de app geen toelichting door AI aan.

## Verwijzing vanuit de chat

De orkestrator kan twee korte teksten zelf vergelijken en blijft dat doen. Vraagt iemand om twee versies van een heel document te vergelijken of om een was-wordt-tabel, dan wijst de orkestrator op de app, met een link (`/vergelijken/`) en de plek in het Apps-menu. Een taalmodel kan in een lang document wijzigingen overslaan; de app doet dat niet.

Technisch is dit een korte instructie die per verzoek achter de masterprompt wordt gezet, ook achter een eigen prompt van de organisatie. Ze komt er alleen bij als de app aan staat en de instelling *Laat de orkestrator in de chat naar deze app verwijzen* aan staat. De tekst staat in `services/admin-overlay/admin/lib/orchestrator-app-hints.js`. Een wijziging van de instelling werkt vanaf het volgende chatbericht.

## Hoe het werkt

- De pagina en modules staan in [de appmap](../overlay/src/apps/vergelijken/). Er is geen bundler, extra afhankelijkheid of frontendbuild.
- De browser praat alleen met **/govchat-api/vergelijken**, via de bestaande proxy naar de adminservice. Elke aanroep vereist een ingelogde gebruiker; wijzigingen vereisen daarnaast een verzoek vanaf de eigen site.
- De vergelijking staat in `services/admin-overlay/admin/lib/vergelijken-core.js`. Het Word-bestand wordt op de server gemaakt met de bibliotheek die ook de Office-documenten maakt.
- Voor de toelichting roept de adminservice het model aan via `${LITELLM_URL}/v1/chat/completions` met de ingestelde alias. Er is geen n8n-workflow en geen nieuwe tool voor de orkestrator: de vergelijking heeft een eigen scherm nodig om beide documenten aan te nemen en de tabel te tonen.
- De paginaroutes **/vergelijken** en **/vergelijken/** en de uploadroute staan in [de proxyconfiguratie](../nginx/librechat-overlay.conf). De pagina heeft een eigen strikte Content-Security-Policy.

## Uitrol

1. Neem de appbestanden en de proxyconfiguratie mee en herstart nginx.
2. Bouw het image van de adminservice opnieuw en herstart die service. `docker-compose.yml` geeft de `VERGELIJKEN_*`-variabelen door.
3. Zet de app aan in **GovChat Admin → Vergelijken** of met `VERGELIJKEN_ENABLED=true`. De tegel verschijnt dan vanzelf in het app-menu. Zie [Apps in het menu en op het startscherm](apps-en-startscherm.md).
4. Wil je de toelichting door AI gebruiken, controleer dan of het model uit `VERGELIJKEN_MODEL` in LiteLLM bestaat. Wil je dat niet, zet dan `VERGELIJKEN_AI_ENABLED=false`.

Terugdraaien kan door de app weer uit te zetten. Opgeslagen vergelijkingen staan in `vergelijken-state.json` in de datamap van de adminservice.

## Validatie zonder live diensten

De tests gebruiken een nagebootst taalmodel en verzonnen teksten. Ze raken geen live omgeving, extractor of model:

    node --test tests/vergelijken/*.test.js tests/overlay/vergelijken.test.js

[De Playwright-smoketest](../tests/overlay/vergelijken-smoke.cjs) start op de eigen machine de echte routes, service en instellingen met een nagebootst model en doorloopt de pagina en de beheerpagina in licht, donker en mobiel:

    node tests/overlay/vergelijken-smoke.cjs

`VERGELIJKEN_SCREENSHOTS` bepaalt waar de screenshots komen; standaard is dat een tijdelijke map buiten de repository. Dit is geen test van de kwaliteit van de toelichting door een echt model en geen volledige toegankelijkheidsaudit.
