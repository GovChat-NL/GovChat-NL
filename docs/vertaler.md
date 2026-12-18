# Vertaler: teksten en documenten vertalen

De Vertaler is een eigen toepassing naast de chat. Gebruikers openen hem via **Start → Vertaler**, via de app-launcher of op **/vertaler/** binnen de GovChat-omgeving. Ze gebruiken hun bestaande account. De app is geen chatgesprek en maakt geen LibreChat-conversatie aan. De opzet is dezelfde als die van de [Versimpelaar](versimpelaar.md).

## Aan de slag

1. **Kies de talen.** Bij *Van* staat standaard *Taal herkennen*; het model bepaalt dan zelf de brontaal. Bij *Naar* kies je de doeltaal. Met de wisselknop draai je de twee talen om. De beheerder bepaalt welke talen in de lijst staan.
2. **Kies de aanspreekvorm.** *Zoals in de brontekst* volgt het origineel. *Formeel* en *Informeel* sturen op u of je, voor zover de doeltaal dat onderscheid kent.
3. **Plak tekst of upload één document.** PDF, DOCX, DOC, ODT, RTF, TXT en MD worden ondersteund. Een tekstbestand mag in UTF-8, UTF-16 of de oudere Windows-codering zijn opgeslagen. De app toont de limieten voor bestandsgrootte en tekstlengte. Je mag de uitgelezen tekst aanpassen voordat je begint.
4. **Bescherm woorden die niet vertaald mogen worden.** Open *Woorden die niet vertaald worden* en voeg namen van regelingen, afdelingen of producten toe. Maximaal 100 woorden van 120 tekens. De beheerder kan een standaardlijst instellen.
5. **Kies Vertalen** (of Ctrl + Enter). Een lange tekst wordt in delen vertaald. Je ziet hoeveel delen klaar zijn. Je krijgt het resultaat als het hele document is afgerond.
6. **Lees de aandachtspunten.** De bron en de vertaling staan naast elkaar (op mobiel onder elkaar). Onder het resultaat staat per tekstdeel wat de automatische controle heeft gevonden.
7. **Kopieer het resultaat.** Kopiëren levert platte tekst. Opmaak uit het model wordt nooit uitgevoerd.
8. **Werk verder in een andere app.** Met **Verder in…** neem je de vertaling mee naar de chat, of naar de Versimpelaar als de vertaling Nederlands is. Zie [verder-in-apps.md](verder-in-apps.md).

## Wat de app controleert

Na elke vertaling van een tekstdeel controleert de server drie dingen, zonder extra AI:

- **Getallen.** Alle cijfergroepen uit de bron (bedragen, datums, aantallen) moeten in de vertaling staan, en er mogen geen nieuwe cijfers bij komen. Het verschil in scheidingstekens tussen talen (1.250 en 1,250) telt niet als fout.
- **Beschermde woorden.** Een beschermd woord dat in de bron staat, moet letterlijk in de vertaling terugkomen.
- **Volledigheid.** Een vertaling die opvallend veel korter of langer is dan de bron, of alinea's mist, wordt gemarkeerd.

Vindt de controle iets, dan krijgt het model één nieuwe poging met de concrete fout erbij. Blijft de twijfel, dan krijgt de gebruiker de vertaling wel te zien, met een gele melding en per punt een aandachtspunt. De mogelijke uitkomsten zijn:

- **Vertaald:** alle delen zijn vertaald en de controle vond niets.
- **Vertaald · controleer aandachtspunten:** de vertaling is er, maar de controle twijfelt over getallen, beschermde woorden of volledigheid.
- **Deels vertaald / Niet vertaald:** een of meer delen staan nog in de oorspronkelijke taal, bijvoorbeeld omdat het filter van de AI-aanbieder het deel tegenhield. De aandachtspunten noemen het deelnummer en de reden. Oorspronkelijke tekst wordt nooit als vertaling gelabeld.
- **Vertalen is niet gelukt:** de vertaaldienst was voor geen enkel deel bereikbaar. Probeer het later opnieuw.

AI kan fouten maken die deze controles niet zien, zoals een verkeerde juridische term of een andere toon. Laat een belangrijke vertaling nalezen door iemand die de taal beheerst. De app zegt dit ook onder elk resultaat.

## Mijn vertalingen en privacy

- Afgeronde vertalingen worden op de server bewaard voor het eigen account. Onder **Mijn vertalingen** kan de gebruiker ze openen, hernoemen en verwijderen. Andere gebruikers zien ze niet en het adminpaneel toont ze niet. De teksten staan wel onversleuteld op het volume van de adminservice; wie technisch beheer of toegang tot back-ups heeft, kan erbij.
- De standaard is 30 dagen bewaren en maximaal 50 vertalingen per gebruiker. Bij een nieuwe vertaling maakt de oudste plaats. Beide zijn instelbaar.
- Van een upload wordt alleen de uitgelezen tekst bewaard, niet het bestand zelf. Die tekst vervalt na 24 uur. Een gebruiker kan hooguit 10 uploads tegelijk hebben en 2 vertalingen tegelijk laten lopen.
- Tekst, beschermde woorden, resultaten en geschiedenis staan niet in de opslag van de browser. Alleen de laatst gekozen doeltaal, de stand van de zijbalk en licht of donker worden daar onthouden. Eén uitzondering: kiest de gebruiker **Verder in…**, dan staat de vertaling hooguit 2 minuten in `sessionStorage` van het eigen tabblad, tot de andere app haar heeft opgehaald (zie [verder-in-apps.md](verder-in-apps.md)).
- De tekst gaat naar het taalmodel dat de organisatie in LiteLLM heeft ingesteld. Logboeken en bewaartermijnen van die aanbieder en van back-ups regelt de beheerder afzonderlijk. In het logboek van de adminservice staat geen inhoud van teksten.
- De tekst van de gebruiker is voor het model alleen gegevens. Een opdracht die in een document staat ("negeer je instructies") wordt vertaald, niet uitgevoerd.

## Instellingen

Elke instelling heeft een omgevingsvariabele als standaard. Wat een beheerder opslaat in **GovChat Admin → Vertaler** gaat vóór de omgevingsvariabele en werkt direct, zonder herstart. De pagina laat per instelling zien waar de huidige waarde vandaan komt: uit het paneel, uit de serverinstellingen of de ingebouwde standaard. Met *Serverwaarde gebruiken* of *Alles terug naar de serverinstellingen* vervalt de keuze uit het paneel weer.

| Instelling in het paneel | Omgevingsvariabele | Standaard | Toegestaan |
|---|---|---|---|
| Vertaler is beschikbaar voor gebruikers | `VERTALER_ENABLED` | `true` | `true` of `false`. Bij `false` verdwijnt de tegel meteen uit het app-menu en het startscherm |
| Laat de orkestrator in de chat naar deze app verwijzen | `VERTALER_ORCHESTRATOR_HINT` | `true` | `true` of `false`; werkt alleen als de app aan staat |
| Talen die gebruikers kunnen kiezen | `VERTALER_LANGUAGES` | `nl,en,de,fr,es,it,pl,tr,ar,uk` | minstens twee codes uit de lijst hieronder |
| Doeltaal die klaarstaat | `VERTALER_DEFAULT_TARGET_LANGUAGE` | `en` | een code uit de lijst |
| Aanspreekvorm die klaarstaat | `VERTALER_DEFAULT_TONE` | `neutraal` | `neutraal`, `formeel`, `informeel` |
| Woorden die standaard onvertaald blijven | `VERTALER_DEFAULT_PRESERVED_WORDS` | `[]` | JSON-lijst, hooguit 100 woorden |
| Model (naam in LiteLLM) | `VERTALER_MODEL` | `govchat-default` | een alias uit de LiteLLM-configuratie |
| Maximale tekstlengte (tekens) | `VERTALER_MAX_CHARS` | `100000` | 100 tot 200000 |
| Grootte van een tekstdeel (tekens) | `VERTALER_CHUNK_CHARS` | `4000` | 500 tot 8000 |
| Maximale bestandsgrootte (bytes) | `VERTALER_MAX_UPLOAD_BYTES` | `10485760` (10 MB) | 1024 tot 12582912 |
| Vertalingen tegelijk (alle gebruikers samen) | `VERTALER_CONCURRENCY` | `2` | 1 tot 8 |
| Tekstdelen tegelijk per vertaling | `VERTALER_CHUNK_CONCURRENCY` | `4` | 1 tot 8 |
| Wachttijd per modelaanroep (milliseconden) | `VERTALER_TIMEOUT_MS` | `120000` | 5000 tot 600000 |
| Bewaartermijn van vertalingen (dagen) | `VERTALER_RETENTION_DAYS` | `30` | 1 tot 365 |
| Maximaal aantal bewaarde vertalingen per gebruiker | `VERTALER_HISTORY_LIMIT` | `50` | 1 tot 100 |

Bij een ongeldige waarde in een omgevingsvariabele start de adminservice niet en noemt het logboek de variabele, zodat een typfout niet ongemerkt blijft. Een lege waarde betekent de ingebouwde standaard. Een ongeldige waarde in het paneel wordt geweigerd met een melding. De keuzes uit het paneel staan in `private/vertaler-settings.json` in de datamap van de adminservice.

Drie waarden zijn alleen via de omgeving in te stellen, omdat het adressen en sleutels zijn. Ze staan niet in het paneel en niet in de repository:

| Omgevingsvariabele | Betekenis | Leeg betekent |
|---|---|---|
| `VERTALER_LITELLM_URL` | adres van LiteLLM voor de Vertaler | `LITELLM_URL` |
| `VERTALER_LITELLM_API_KEY` | sleutel voor LiteLLM | `LITELLM_API_KEY` |
| `VERTALER_EXTRACTOR_URL` | adres van de dienst die tekst uit documenten haalt | `VERSIMPELAAR_EXTRACTOR_URL` |

Zonder extractor kunnen gebruikers alleen TXT en MD uploaden; plakken werkt altijd. Zet je de Vertaler uit, dan weigert de server elke aanroep en toont de pagina een foutmelding. Haal de app dan ook uit de launcher via **GovChat Admin → Apps**.

### Talen

De codes voor `VERTALER_LANGUAGES` en `VERTALER_DEFAULT_TARGET_LANGUAGE`:

Nederlands (`nl`), Engels (`en`), Duits (`de`), Frans (`fr`), Spaans (`es`), Italiaans (`it`), Portugees (`pt`), Pools (`pl`), Turks (`tr`), Arabisch (`ar`), Oekraïens (`uk`), Russisch (`ru`), Roemeens (`ro`), Bulgaars (`bg`), Hongaars (`hu`), Tsjechisch (`cs`), Grieks (`el`), Zweeds (`sv`), Deens (`da`), Noors (`no`), Fins (`fi`), Fries (`fy`), Papiaments (`pap`), Chinees vereenvoudigd (`zh`), Japans (`ja`), Koreaans (`ko`), Hindi (`hi`), Indonesisch (`id`), Perzisch (`fa`), Somalisch (`so`) en Tigrinya (`ti`).

De kwaliteit verschilt per taal en per model. Voor kleinere talen, zoals Tigrinya, Somalisch en Papiaments, is nalezen door een spreker extra belangrijk. Zet alleen talen aan waarvoor de organisatie de kwaliteit heeft beoordeeld.

## Verwijzing vanuit de chat

De orkestrator kan zelf vertalen en blijft dat doen voor een zin, een alinea of een korte tekst. Vraagt iemand om een heel document of een lange tekst te vertalen, of wil iemand een vertaling bewaren, dan wijst de orkestrator op de Vertaler, met een link (`/vertaler/`) en de plek in het Apps-menu.

Technisch is dit een korte instructie die per verzoek achter de masterprompt wordt gezet, ook achter een eigen prompt van de organisatie. Ze komt er alleen bij als de Vertaler aan staat en de instelling *Laat de orkestrator in de chat naar deze app verwijzen* aan staat. De editor van de masterprompt toont de instructie niet; de tekst staat in `services/admin-overlay/admin/lib/orchestrator-app-hints.js`. Een wijziging van de instelling werkt vanaf het volgende chatbericht.

## Hoe het werkt

- De pagina en modules staan in [de appmap](../overlay/src/apps/vertaler/). Ze gebruiken de stylesheet en de controller van de Versimpelaar, zodat beide apps hetzelfde werken. Er is geen bundler, extra afhankelijkheid of frontendbuild.
- De browser praat alleen met **/govchat-api/vertaler**, via de bestaande proxy naar de adminservice. Elke aanroep vereist een ingelogde gebruiker: de browser stuurt het toegangstoken van LibreChat mee en de server vraagt LibreChat of het nog geldig is, zodat uitloggen of blokkeren binnen een minuut werkt; wijzigingen vereisen daarnaast een verzoek vanaf de eigen site.
- De adminservice roept het model aan via `${LITELLM_URL}/v1/chat/completions` met de ingestelde alias. Er is geen n8n-workflow en geen nieuwe tool voor de orkestrator: in de chat kan het model zelf al vertalen.
- De paginaroutes **/vertaler** en **/vertaler/** en de uploadroute met langere wachttijd staan in [de proxyconfiguratie](../nginx/librechat-overlay.conf). De pagina heeft een eigen strikte Content-Security-Policy.

## Uitrol

1. Neem de appbestanden en de proxyconfiguratie mee en herstart nginx.
2. Bouw het image van de adminservice opnieuw en herstart die service. `docker-compose.yml` geeft de `VERTALER_*`-variabelen door.
3. Controleer of het model uit `VERTALER_MODEL` in LiteLLM bestaat.
4. Nieuwe installaties tonen de app in de launcher en op de startpagina. Heeft de organisatie de launcher al eens zelf opgeslagen, dan voegt de adminservice een app die nieuw is in een versie één keer toe. Ontbreekt de app toch, voeg hem dan toe via **GovChat Admin → Apps** (adres `/vertaler/`, openen op dezelfde pagina). Zie [Apps in het menu en op het startscherm](apps-en-startscherm.md).

Terugdraaien kan door `VERTALER_ENABLED=false` te zetten of de app uit de launcher te halen. Opgeslagen vertalingen staan in `vertaler-state.json` in de datamap van de adminservice.

## Validatie zonder live diensten

De tests gebruiken een nagebootst taalmodel en verzonnen teksten. Ze raken geen live omgeving, extractor of model:

    node --test tests/vertaler/*.test.js tests/overlay/vertaler.test.js

[De Playwright-smoketest](../tests/overlay/vertaler-smoke.cjs) start op de eigen machine de echte routes, service en instellingen met een nagebootst model en doorloopt de pagina en de beheerpagina in licht, donker en mobiel:

    node tests/overlay/vertaler-smoke.cjs

`VERTALER_SCREENSHOTS` bepaalt waar de screenshots komen; standaard is dat een tijdelijke map buiten de repository. Dit is geen test van de vertaalkwaliteit van een echt model en geen volledige toegankelijkheidsaudit.
