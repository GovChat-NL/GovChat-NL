# Limieten per gebruiker en groep

Met het [maandbudget](inzicht-gebruik.md) zie je of de organisatie als geheel binnen het budget blijft. Met **limieten** begrens je daarnaast wat één gebruiker of één afdeling mag gebruiken: een aantal vragen en afbeeldingen per dag en per maand, ook per model. Zo kan één enthousiaste gebruiker of afdeling niet het budget van de hele organisatie opmaken, en kun je een duur model voor iedereen beschikbaar houden zonder dat het ongemerkt het standaardmodel wordt.

Limieten staan standaard **uit**. Je stelt ze in onder **GovChat Admin → Toegang en controle → Limieten**.

![De pagina Limieten met het gebruik per groep, de standaard per gebruiker, groepen en uitzonderingen](img/limieten.png)

## Wat er wordt geteld

| Soort | Wat telt als één |
| --- | --- |
| Vragen | Een vraag in de chat (ook een opnieuw gegenereerd of bewerkt bericht) en een nieuwe taak in een app: een vertaling, een vereenvoudiging, een document in Anonimiseren of Alt-teksten, een opname in Transcriptie. |
| Afbeeldingen | Een afbeelding die de assistent of de afbeeldingen-app maakt of bewerkt. |
| Vragen aan een model | Een chatvraag die Luna, Terra of Sol beantwoordt. Zo'n vraag telt als vraag én voor het model. |

Voor elke soort stel je een limiet **per dag** en **per maand** in. Een dag loopt tot middernacht en een maand tot de eerste van de volgende maand, in Nederlandse tijd. Limieten gaan over aantallen, niet over kosten: de kosten per gebruiker zijn niet te meten, omdat LiteLLM niet weet welke medewerker een vraag stelde.

## Wie is de gebruiker en wat is een afdeling

De **gebruiker** is het account waarmee iemand inlogt. Het beheerpaneel laat LibreChat het inlogtoken bevestigen, net als bij de apps.

Een **afdeling** is een groep of rol uit het inlogtoken van je identiteitsprovider. De meeste organisaties gebruiken Microsoft Entra ID; daar is dat het **object-id** van een beveiligingsgroep of de **waarde** van een app-rol. Het veld *afdeling* uit Entra ID staat niet standaard in het token, groepen en rollen wel. Het werkt precies zoals bij [toegang tot apps](toegang-tot-apps.md): daar staat hoe je de groepsclaim in Entra ID aanzet, en daar stel je in welke claims worden gelezen (standaard `groups` en `roles`). Groepen die je daar een naam hebt gegeven, kun je op de pagina Limieten uit een lijst kiezen.

Let op:

- Een nieuw lidmaatschap staat pas in een nieuw token. Laat een gebruiker opnieuw inloggen.
- Is iemand lid van meer dan 200 groepen, dan laat Entra ID de lijst uit het token weg. Voor die gebruiker geldt dan alleen de standaard. Met *alleen groepen die aan de toepassing zijn toegewezen* of met app-rollen voorkom je dat.
- Groepen staan alleen in het token als gebruikers via de identiteitsprovider inloggen en LibreChat dat token doorgeeft (`OPENID_REUSE_TOKENS=true`, de standaard in `docker-compose.yml`). Zonder dat werken de standaard en de uitzonderingen per e-mailadres wel, de groepen niet.

## Welke limiet geldt

Je stelt drie lagen in:

1. **Standaard voor iedere gebruiker.** Geldt voor iedereen die is ingelogd.
2. **Groepen.** Per groep een limiet *per persoon* in die groep, en een limiet voor *de groep samen* per maand.
3. **Uitzonderingen per gebruiker**, op het e-mailadres waarmee iemand inlogt.

Per soort en per periode geldt voor een gebruiker:

- de uitzondering op zijn e-mailadres, als die er is;
- anders de ruimste limiet per persoon van de groepen waar hij in zit;
- anders de standaard.

Een leeg vak bij een groep of uitzondering betekent *volg de laag eronder*. **0** betekent *geen limiet*. Bij de standaard betekent een leeg vak ook geen limiet.

Een limiet voor de groep samen geldt voor alle leden, ook voor iemand met een uitzondering. Zit iemand in twee groepen met zo'n limiet, dan telt zijn vraag bij beide mee en houdt de eerste die op is hem tegen. Een groep telt mee vanaf het moment dat hij een limiet heeft.

## Wat de gebruiker merkt

Wie zijn limiet bereikt, krijgt een melding met wanneer hij weer verder kan, bijvoorbeeld:

> Je hebt je limiet van 50 vragen per dag bereikt. Morgen kun je weer verder.

- **In de chat** verschijnt de melding als foutmelding bij het bericht. De vraag gaat niet naar het taalmodel.
- **In een app** verschijnt de melding bij het starten van een nieuwe taak. Lopend werk kan de gebruiker nog afmaken en downloaden.
- **Bij een model** antwoordt de assistent met de melding en het verzoek een ander model te kiezen. Die vraag telt niet mee. Staat de modelkeuze op [Auto](orchestrator-model-choice.md#auto-per-vraag-het-passende-model), dan kiest GovChat zelf een model waarvoor nog ruimte is.
- **Bij afbeeldingen** meldt de assistent dat de limiet is bereikt; de afbeeldingen-app toont de melding direct.

Onder *Melding en signaal* kun je een eigen zin toevoegen, bijvoorbeeld waar iemand meer kan aanvragen.

## Het overzicht

Bovenaan de pagina staat het gebruik van de lopende maand: het aantal vragen en afbeeldingen, het aantal gebruikers, hoeveel gebruikers een limiet bereikten en hoeveel verzoeken zijn geweigerd. Per groep met een limiet zie je hoeveel er is gebruikt en hoeveel dat is van de limiet voor de groep samen. Onder *Eerdere maanden* staan de totalen van de laatste twaalf maanden.

Er staan geen personen in het overzicht. Je kunt dus niet zien hoeveel vragen één medewerker stelde.

Nadert of bereikt een groep zijn maandlimiet, dan geeft de pagina [Signalering](signalering.md) het signaal *Limieten per groep*, en een melding per mail of webhook als je die hebt ingesteld. De grens stel je in onder *Melding en signaal* (standaard 80 procent).

## Wat er wordt bewaard

Voor het verwerkingsregister:

- **Instellingen** staan in `private/usage-limits.json` in de datamap van het beheerpaneel. Daarin staan de kenmerken en namen van groepen en de e-mailadressen van de uitzonderingen. Bij [instellingen vergelijken](instellingen-vergelijken.md) gaat daarvan alleen een controlegetal mee.
- **Tellingen** staan in `private/usage-limit-counters.json`: per soort het aantal van vandaag en van deze maand, voor het totaal, per groep met een limiet en per gebruiker. Een gebruiker staat er onder een HMAC van zijn gebruikers-id, met een sleutel die elke maand wisselt. Namen, e-mailadressen, vragen en antwoorden staan er niet in.
- Bij de overgang naar een nieuwe maand vervallen alle tellingen per gebruiker en de sleutel. Van de voorbije maand blijven alleen totalen over (twaalf maanden).
- Welke groepen een gebruiker heeft, onthoudt het beheerpaneel hooguit twaalf uur en alleen in het geheugen. Dat is nodig omdat n8n bij een vraag aan een model of een afbeelding alleen het gebruikers-id kent. Na een herstart van het beheerpaneel geldt voor model en afbeelding de standaard tot de gebruiker weer een vraag stelt.
- Bij een [AVG-verzoek](avg-verzoeken.md) hoeft er niets te gebeuren: de telling is niet op naam te vinden en vervalt aan het eind van de maand.

## Hoe het werkt

- **Chat.** De proxy vraagt GovChat Admin bij elk nieuw chatbericht of de gebruiker nog een vraag mag stellen, voordat het bericht naar LibreChat gaat. GovChat Admin telt de vraag en antwoordt met doorgaan of met de melding.
- **Apps.** GovChat Admin controleert en telt bij het starten van een taak.
- **Model.** De orkestrator vraagt GovChat Admin per vraag welk taalmodel bij de keuze hoort. GovChat Admin telt de vraag dan voor dat model, of geeft de melding terug.
- **Afbeeldingen.** De afbeeldingenworkflow vraagt GovChat Admin vlak voor het maken van een afbeelding of het mag. De vaste grens van zes afbeeldingen per uur per gebruiker blijft daarnaast gelden.

Een limiet is een rem op gebruik, geen toegangscontrole. Daarom houdt een storing niemand tegen: zijn de instellingen onleesbaar, of is GovChat Admin uit of niet bereikbaar, dan gaat elke vraag gewoon door. Wie welke app mag gebruiken, regel je met [toegang tot apps](toegang-tot-apps.md).

Niet geteld worden: achtergrondwerk zoals het verwerken van documenten, de titel die LibreChat bij een gesprek maakt, en het volgen of afbreken van een antwoord.

## Instellingen

Wat je op de pagina opslaat, gaat voor de waarden in `.env` en werkt direct, zonder herstart. De voorrang geldt voor het hele blok: zodra je in het paneel opslaat, worden de `GOVCHAT_LIMITS_*`-variabelen niet meer gelezen. Met *Terug naar de serverinstellingen* gelden ze weer.

| Omgevingsvariabele | Standaard | Wat het doet |
| --- | --- | --- |
| `GOVCHAT_LIMITS_ENABLED` | `false` | Limieten aan of uit. |
| `GOVCHAT_LIMITS_USER_DAILY` | leeg | Vragen per gebruiker per dag. Leeg of `0` is geen limiet. |
| `GOVCHAT_LIMITS_USER_MONTHLY` | leeg | Vragen per gebruiker per maand. |
| `GOVCHAT_LIMITS_IMAGES_DAILY` | leeg | Afbeeldingen per gebruiker per dag. |
| `GOVCHAT_LIMITS_IMAGES_MONTHLY` | leeg | Afbeeldingen per gebruiker per maand. |
| `GOVCHAT_LIMITS_MODELS` | leeg | Vragen per gebruiker per model, als JSON. |
| `GOVCHAT_LIMITS_GROUPS` | leeg | Limieten per groep, als JSON. |
| `GOVCHAT_LIMITS_USERS` | leeg | Uitzonderingen per e-mailadres, als JSON. |
| `GOVCHAT_LIMITS_WARN_PERCENT` | `80` | Signaal als een groep zoveel procent van zijn maandlimiet heeft gebruikt. `0` waarschuwt alleen bij een bereikte limiet. |
| `GOVCHAT_LIMITS_MESSAGE` | leeg | Extra tekst achter de melding voor de gebruiker (maximaal 300 tekens). |

De vorm van de JSON-waarden, met verzonnen voorbeelden:

```sh
# Per model: luna, terra en sol, elk met day en month
GOVCHAT_LIMITS_MODELS='{"sol":{"day":20,"month":200}}'

# Per groep: "user" geldt per persoon, "total" voor de groep samen per maand
GOVCHAT_LIMITS_GROUPS='[{"id":"00000000-0000-0000-0000-000000000000","name":"Griffie","user":{"questions":{"day":100},"images":{"day":10},"models":{"sol":{"day":40}}},"total":{"questions":5000,"images":200,"models":{"sol":1000}}}]'

# Per e-mailadres: 0 is geen limiet
GOVCHAT_LIMITS_USERS='[{"email":"voornaam.achternaam@organisatie.example","user":{"questions":{"day":0}}}]'
```

Een ongeldige waarde in `.env` zet de limieten niet stil aan of uit: de pagina meldt de fout en tot die is hersteld wordt niemand begrensd.

## In gebruik nemen

1. Werk de server bij volgens [bijwerken](bijwerken.md). De proxy en de workflows van de orkestrator en de afbeeldingen zijn gewijzigd: de migraties maken de proxy opnieuw aan en `make reload-workflows` laadt de workflows.
2. Wil je limieten per afdeling, zet dan de groepsclaim aan zoals beschreven bij [toegang tot apps](toegang-tot-apps.md#entra-id-klaarzetten).
3. Open **GovChat Admin → Limieten**, vul de limieten in en zet *Limieten gebruiken* aan.
4. Controleer na een dag het overzicht: aan het aantal gebruikers dat een limiet bereikte zie je of de limieten te krap staan.

## Grenzen

- Limieten per model gelden voor de chat via de orkestrator. De apps gebruiken hun eigen model en tellen alleen als vraag.
- Een geweigerde vraag aan een model kost toch één korte aanroep van het taalmodel, omdat de assistent de melding als antwoord geeft.
- De limiet op chatvragen werkt alleen als gebruikers via de proxy van GovChat-NL bij LibreChat komen. Dat is in de standaardopstelling altijd zo.
- Tellingen worden hooguit elke vijftien seconden weggeschreven. Na een harde stop van het beheerpaneel kunnen de laatste vragen ontbreken.
