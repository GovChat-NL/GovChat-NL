# Zichtbaarheid van instellingen en afgedwongen standaardwaarden

Met deze functie bepaalt de beheerder welke onderdelen van het instellingenvenster van LibreChat gebruikers zien. Elk tabblad, elke sectie en elke losse instelling heeft een eigen omgevingsvariabele.

## Verbergen is geen autorisatie en verwijdert geen gegevens

Een verborgen instelling is alleen niet zichtbaar. Verbergen geeft of ontneemt geen toegang tot een functie, en wist geen gegevens.

De optionele route naar LibreChat v0.8.9 heeft een eigen catalogus; zie [zichtbaarheid op v0.8.9](settings-visibility-v0.8.9.md).

De volledige lijst met instellingen is opgemaakt voor LibreChat v0.8.8, commit e8f3be08623663d4ad7f7241e693c94469b63bb0. Het gaat om 73 instellingen in zeven tabbladen, plus 62 onderliggende onderdelen (voorkeuren, formulieren en details) die je apart kunt verbergen. Elke instelling heeft een eigen variabele, ook als ze niet beschikbaar is, aan een voorwaarde hangt of van een rol afhangt. De broninventaris beschrijft ook de bedieningselementen eromheen: keuzelijsten, dynamische gegevens, controlestappen, annuleren, sluiten, navigatie en statusmeldingen. Dat zijn geen nieuwe instellingen die worden opgeslagen.

De aanpassing filtert de lijst met instellingen van LibreChat voordat het venster wordt opgebouwd, ook in de zoekresultaten. Ze zoekt niet op vertaalde labels, houdt de pagina niet in de gaten en verbergt geen getoonde onderdelen met CSS. Lege secties en tabbladen verdwijnen. Is het gekozen tabblad niet meer beschikbaar, dan opent het eerste beschikbare tabblad, ook als Algemeen is verborgen. Zijn alle tabbladen verborgen, dan blijven sluiten en zoeken bruikbaar.

Het beleid werkt ook zonder de overlay op de proxy, en los van de minimale interface. De voorwaarden van LibreChat zelf (rol en configuratie) blijven leidend: een instelling tonen geeft nooit toegang tot een functie.

## Standaardwaarden en waarden van LibreChat

| Instelling | Standaard zichtbaar? | Hoe de waarde of werking wordt afgedwongen |
| --- | --- | --- |
| atCommand | Verborgen | De bestaande opslagplek in LibreChat is vervangen door een waarde die altijd onwaar is. |
| modularChat | Verborgen | De bestaande opslagplek in LibreChat is vervangen door een waarde die altijd onwaar is. |
| referenceSavedMemories | Verborgen | `memory.disabled: true` in de YAML van de installatie. |
| Langfuse, alle instellingen onder Account | Verborgen | Geen waarde gewijzigd; de Langfuse-koppeling aan de serverkant wordt niet uitgezet. |
| Alle sleutels van aanbieders intrekken, TTS-cache wissen, alle chats verwijderen | Verborgen | Er wordt niets gewijzigd of verwijderd; de autorisatie van de API blijft gelijk. |
| Overige instellingen | Zichtbaar | Waarden, standaarden en voorkeuren van LibreChat blijven ongewijzigd. |

LibreChat heeft **geen serverinstelling voor atCommand of modularChat**. De standaard in de browseropslag aanpassen is niet genoeg: een oude opgeslagen waarde "aan" wint dan. Daarom vervangt een kleine aanpassing precies deze twee opslagplekken, vóór de eerste weergave. Lezen geeft altijd "uit" en aanzetten lukt niet. Eerder opgeslagen waarden worden niet gelezen en niet overschreven. Er zijn **geen extra omgevingsvariabelen om deze functies aan of uit te zetten**. De schakelaars zichtbaar maken zet de functies niet aan; ze blijven op "uit" staan.

Voor geheugen gebruikt GovChat de bestaande blokkade van LibreChat aan de serverkant, geen tweede voorkeur. De meegeleverde YAML zet geheugen uitdrukkelijk uit. Dat gaat vóór oude persoonlijke voorkeuren en vóór ingestelde extractie-agents. Bestaande herinneringen blijven bewaard. Wil je geheugen bewust weer aanzetten, gebruik dan `memory.disabled: false` in je eigen YAML en maak de voorkeur zo nodig apart zichtbaar. Gebruik je een eigen `CONFIG_PATH`, dan is dat bestand leidend en moet het hetzelfde geheugenbeleid bevatten. De aanpassing overschrijft nooit een gekoppelde YAML of documenten van gebruikers.

Regels met builddetails verbergen haalt die gegevens niet uit de kopie van de diagnose. Verberg ook de knop om de diagnose te kopiëren als die gegevens niet gedeeld mogen worden. De Langfuse-status verbergen stopt de verbindingstest van LibreChat niet als een beheerder het verbindingsformulier bewust zichtbaar maakt. Formulieren voor sleutels van aanbieders die op meer plekken voorkomen, volgen overal dezelfde zichtbaarheid.

## Uitrol en configuratie

Gebruik het volledige voorbeeldbestand [.env.settings-visibility.example](../.env.settings-visibility.example) en de [gegenereerde catalogus](settings-visibility-catalog.md). Neem alleen de gewenste waarden over in de omgeving van je installatie; vervang een bestaande omgeving niet door het voorbeeld.

Het Compose-bestand `docker-compose.override.yml` geeft **elke** variabele uit de catalogus door aan LibreChat. Zet je een variabele op de host zonder dit bestand, dan komt ze niet in de container. Bij Kubernetes of een andere opzet koppel je de drie runtimebestanden zelf en roep je het instellingenscript aan voordat de backend start, net als bij de huisstijl.

Opbouw van de variabelen:

- `GOVCHAT_SETTINGS_TAB_…_VISIBLE`: een heel tabblad.
- `GOVCHAT_SETTINGS_SECTION_…_VISIBLE`: een sectie binnen een tabblad.
- `GOVCHAT_SETTINGS_ITEM_…_VISIBLE`: een losse instelling of een onderliggend onderdeel.

De namen zijn taalonafhankelijk: camelCase wordt UPPER_SNAKE_CASE en punten worden underscores. Alleen de exacte waarden `true` en `false` zijn toegestaan. Niet ingesteld of leeg betekent de gedocumenteerde standaard. Bij een ongeldige waarde of een onbekende variabelenaam start LibreChat niet; de melding noemt de naam van de variabele, nooit een geheime waarde. Het bovenliggende niveau wint: een zichtbare instelling komt niet terug als haar sectie of tabblad verborgen is.

Voorbeelden (alle alleen voor zichtbaarheid):

    GOVCHAT_SETTINGS_ITEM_THEME_VISIBLE=false
    GOVCHAT_SETTINGS_ITEM_FORK_SETTINGS_SPLIT_AT_TARGET_VISIBLE=false
    GOVCHAT_SETTINGS_SECTION_CHAT_PROMPTS_VISIBLE=false
    GOVCHAT_SETTINGS_TAB_SPEECH_VISIBLE=false
    GOVCHAT_SETTINGS_ITEM_AVATAR_VISIBLE=true
    GOVCHAT_SETTINGS_ITEM_LANGFUSE_CONNECTION_VISIBLE=true

Maak je één instelling onder Account zichtbaar, dan verschijnt het tabblad alleen als de voorwaarde van LibreChat dat toestaat. Langfuse zichtbaar maken geeft geen toegang tot de Langfuse-verbinding. De normale en de minimale interface kunnen verschillende rechten en functies hebben. Het zichtbaarheidsbeleid is in beide gelijk en zet nooit een functie aan die de minimale interface verbergt.

Maak na een wijziging de LibreChat-container opnieuw aan, op de manier die je installatie daarvoor gebruikt. Alleen de proxy herladen is niet genoeg. Er is geen databasemigratie en geen taak om voorkeuren te herstellen nodig. Bij een herstart gebruikt de aanpassing onveranderlijke kopieën van de oorspronkelijke bestanden, zodat het beleid opnieuw wordt toegepast en niet bovenop een eerdere aanpassing komt. Die kopieën staan in de container, niet in de repository of bij de gebruikersgegevens.

## Bijwerken en cache

De aanpassing gebruikt Acorn, dat al in de vastgezette image zit. Er wordt niets gedownload en de frontend hoeft niet opnieuw gebouwd te worden. Bij het starten controleert de aanpassing alle 73 instellingen en hun volgorde, de structuur van de onderliggende onderdelen, de afspraken met LibreChat over selectie, context en terugval op een ander tabblad, en de ondersteuning van de service worker. Bij een image die niet wordt ondersteund, start LibreChat niet, in plaats van verborgen instellingen stilzwijgend te tonen.

Aangepast JavaScript heeft kloppende gzip- en Brotli-varianten. Een revisie die uit het beleid is afgeleid, komt in de adressen van de modules, in de HTML en in de voorgeladen bestanden van Workbox. Daardoor leveren oude bestandsnamen geen verouderde, niet-aangepaste code. Gebruikers met een open pagina moeten die na de uitrol opnieuw laden. Dit is geen autorisatiegrens voor pagina's die al open staan of voor wie bewust rechtstreeks de API aanroept.

Voordat je de vastgezette versie van LibreChat bijwerkt:

1. Bekijk de hele lijst met instellingen van LibreChat **en de samengestelde onderdelen**, niet alleen de vertalingen.
2. Maak de catalogus opnieuw met de generator, op een schone checkout van de bijbehorende LibreChat-versie.
3. Beoordeel wat erbij is gekomen en welke standaarden en voorwaarden zijn veranderd, en werk de structuurcontroles bewust bij.
4. Draai de tests tegen de vastgezette image, de tests voor starten, compressie en cache, en de browsertest met Chromium.
5. Loop opnieuw na hoe geheugen aan de serverkant en in de voorkeuren werkt. Krijgt LibreChat zelf instellingen die je kunt afdwingen, vervang dan de twee gerichte aanpassingen door die instellingen, in plaats van er schakelaars naast te zetten.

## Wat is getest en wat niet

De tests dekken voor elke variabele het gedrag bij `true`, `false`, een ongeldige waarde, een lege waarde en de standaard. Ze dekken ook: unieke namen, een volledige overeenkomst met de lijst van LibreChat, het los verbergen van instellingen en onderdelen, de doorwerking van het bovenliggende niveau, het behoud van rolvoorwaarden, voorwaardelijke en lege tabbladen, en oude opgeslagen voorkeuren met pogingen om ze te wijzigen. Tests tegen de echte image controleren dat geheugen uit staat, dat LibreChat in beide interfaces start, dat herhaald toepassen hetzelfde resultaat geeft en dat de gecomprimeerde bestanden en de cache kloppen.

De browsertest met Chromium serveert de echte LibreChat-applicatie lokaal, met nagebootste antwoorden van de API. Ze doorloopt Nederlands en Engels, de rollen USER en ADMIN, de normale en de minimale interface, oude opgeslagen waarden "aan", zoeken, de focus binnen het venster, verborgen onderdelen, het los verbergen van Thema en de vertakkingsinstellingen, en de terugval als Algemeen verborgen is.

Het is **geen** test tegen een productiebackend, SSO, een echte Langfuse-koppeling of een mobiel apparaat, en geen volledige test van begin tot eind. Instellingen die van een toestand in de code afhangen, ontbreken in de browsertest; hun catalogus en structuur zijn getest tegen de echte image. De vele varianten van de formulieren voor aanbieders en beveiliging zijn geïnventariseerd en op structuur getest, niet stuk voor stuk doorgeklikt in een browser.

Een eerdere fout om te kennen: door een invoeging op dezelfde plek in de gebundelde code kwam het filter ooit bij de toewijzing van het volgende tabblad terecht. De browsertest vond dat. Een aparte test controleert nu dat het filter bij het opbouwen van de lijst hoort.

De precieze testuitslagen staan in de pull request. Leid uit dit document of uit het bestaan van een test niet af dat alles slaagt.
