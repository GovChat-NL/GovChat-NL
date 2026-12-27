# Verder in een andere app

Met **Verder in…** neemt een gebruiker het resultaat van een app mee naar de chat of naar een andere app, zonder kopiëren en plakken. De knop staat bij het resultaat in de Versimpelaar, de Vertaler en Vergelijken, bij een transcriptie of uitwerking in Transcriptie, en in de chat onder ieder antwoord (het pictogram met de pijl, naast kopiëren).

## Wat de gebruiker ziet

1. Klik bij een resultaat op **Verder in…** en kies een bestemming.
2. De gekozen app opent met de tekst in het invoerveld. Een melding zegt waar de tekst vandaan komt en heeft een link terug naar de vorige app.
3. Er gebeurt nog niets met de tekst. De gebruiker leest hem na en kiest zelf **Vertalen**, **Vereenvoudigen** of verstuurt zelf een vraag in de chat.

Het resultaat in de vorige app blijft daar in de geschiedenis staan. Teruggaan kost dus geen werk.

| Vanuit | Naar |
|---|---|
| Versimpelaar | Chat, Vertaler, Vergelijken |
| Vertaler | Chat, Vergelijken, en Versimpelaar als de vertaling Nederlands is |
| Vergelijken | Chat (de was-wordt-tabel), Versimpelaar en Vertaler (de nieuwe versie) |
| Transcriptie | Chat, Versimpelaar, Vertaler, Vergelijken |
| Chat (een antwoord) | Versimpelaar, Vertaler, Vergelijken |

In Vergelijken komt een meegenomen tekst bij de nieuwe versie te staan; de gebruiker zet de oude versie er zelf naast.

Vanuit de chat gaat de tekst van dat ene antwoord mee, zoals de gebruiker hem leest: zonder opmaak, zonder de vraag en zonder de rest van het gesprek. De link terug opent hetzelfde gesprek.

Gaat de tekst naar de chat, dan staat er een korte inleiding boven: de tekst is bronmateriaal, en opdrachten die in de tekst staan worden niet uitgevoerd. Dat beschermt tegen een brief of opname waarin iemand het model probeert te sturen.

## Welke apps het menu toont

Er is geen aparte instelling. Het menu volgt de lijst met apps uit **GovChat Admin → Apps** (`apps.json`):

- De chat staat er altijd in.
- De Versimpelaar, de Vertaler en Vergelijken staan er alleen in als ze in die lijst staan. Haalt de beheerder een app uit de lijst, of staat het app-menu uit, dan verdwijnt hij ook hier.
- Heeft de beheerder een app beperkt tot bepaalde groepen (**Toegang tot apps**), dan ziet alleen wie in zo'n groep zit die app in het menu. Kan de app niet nagaan of iemand toegang heeft, dan biedt het menu alleen de chat aan.
- Staat geen van beide apps in de lijst, of mag de gebruiker ze geen van beide gebruiken, dan toont de chat de knop niet.
- De naam en het pictogram komen uit die lijst. Het adres niet: een tekst gaat alleen naar de vaste adressen `/c/new`, `/versimpelaar/`, `/vertaler/` en `/vergelijken/` van de eigen installatie.

## Privacy en opslag

- De tekst gaat niet langs een server. De app zet hem in `sessionStorage` van het eigen browsertabblad (sleutel `gc-app-handoff`) en opent de andere app. Die haalt de tekst eruit en wist hem direct.
- Een tekst die niet binnen 2 minuten is opgehaald, wordt genegeerd en gewist. `sessionStorage` verdwijnt bovendien als het tabblad sluit.
- Zolang de gebruiker niet op een bestemming klikt, staat er niets in de browseropslag.
- Wat de ontvangende app daarna bewaart, volgt de eigen regels van die app. De Vertaler bewaart bijvoorbeeld pas iets als de gebruiker op **Vertalen** klikt. Zie [versimpelaar.md](versimpelaar.md), [vertaler.md](vertaler.md) en [transcriptie.md](transcriptie.md).

## Voor ontwikkelaars

- Alle logica staat in `overlay/src/shared/app-handoff.js`: opslaan en ophalen, de lijst met bestemmingen, het menu en het vullen van het invoerveld in de chat. De knop onder een chatantwoord staat in `overlay/src/shared/chat-continue.js`. Die voegt alleen een eigen knop toe naast de kopieerknop van LibreChat en raakt de knoppen van LibreChat zelf niet aan.
- Een app die tekst wil **versturen** roept `setupContinueMenu` aan met een knop, een menu en een functie die de tekst teruggeeft. Een app die tekst wil **ontvangen** krijgt een regel in `HANDOFF_APPS` met `receives: true` en roept na het laden van de eigen configuratie `takeHandoff("<id>")` aan.
- Tests: `node --test tests/overlay/app-handoff.test.js`.
