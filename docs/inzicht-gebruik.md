# Gebruik en kosten per maand

Wie moet verantwoorden wat GovChat-NL kost en oplevert, wil weten hoeveel medewerkers het gebruiken, waarvoor, en wat dat per maand kost. In GovChat Admin staat dat onder **Inzicht → Gebruik**, zonder technische hulp en zonder één gesprek te lezen. Met één klik download je het overzicht als CSV voor een rapportage.

Dit overzicht is bedoeld voor bestuur en budget, en voor functioneel beheer dat wil zien of de apps en modellen goed werken. Technische cijfers voor de eigen monitoring horen bij de [metrics van het platform](monitoring.md).

## Wat je ziet

Kies bovenaan een maand. Je ziet dan:

- **Kerncijfers**: het aantal actieve gebruikers, het aantal gesprekken, het aantal gestelde vragen en de geschatte kosten, met het verschil met de vorige maand. Voor de lopende maand staat er geen vergelijking, omdat die maand nog niet compleet is.
- **Per maand**: dezelfde cijfers voor alle maanden in het overzicht onder elkaar.
- **Per app**: hoeveel gebruikers, gesprekken en vragen er in de chat en in het Beleidskompas waren.
- **Per hulpmiddel**: hoeveel gebruikers een hulpmiddel (zoals de kennisbank of het nieuws) gebruikten en hoe vaak.
- **Per model**: het aantal verzoeken, de invoer- en uitvoertokens en de geschatte kosten per model.
- **Bereik en budget** (lopende maand): actieve gebruikers ten opzichte van vorige maand, adoptie (actieve gebruikers ten opzichte van het aantal medewerkers met toegang), kosten per actieve gebruiker, de verwachte kosten voor de hele maand en, als je een maandbudget instelt, hoeveel daarvan op is.
- **Apps buiten de chat**: per app (Vertaler, Versimpelaar, Anonimiseren, Alt-teksten, Transcriptie en Office-documenten) het aantal taken, hoeveel er mislukten, het aantal gebruikers en hoe lang een taak duurt, over 7, 30 of 90 dagen.
- **Responstijd per model**: de tijd tussen een vraag in de chat en het opgeslagen antwoord, per model en per week, met een waarschuwing *Trager* als de mediaan deze week duidelijk hoger is dan in de vier weken ervoor.
- **Hulpmiddelen van de assistent**: per hulpmiddel dat de assistent aanroept (zoals wetten, PDOK, CBS, het nieuws, grafieken, Office-documenten, datasets en de handleiding) hoeveel aanroepen er waren, hoeveel er slaagden en mislukten, de meest voorkomende foutcodes en hoe lang een aanroep duurt, over 7, 30 of 90 dagen.
- **Uploads**: het aantal bestanden dat medewerkers in de chat uploaden, per week en per soort (PDF, Word, Excel, afbeelding en zo verder), met de totale omvang.

Wat de begrippen betekenen:

| Begrip | Betekenis |
| --- | --- |
| Actieve gebruiker | Iemand die in die maand minstens één vraag stelde. |
| Gesprek | Een gesprek waarin in die maand minstens één vraag is gesteld. Een gesprek dat over twee maanden loopt, telt in beide maanden mee. |
| Vraag | Een bericht van een gebruiker. |
| Keer gebruikt | Hoe vaak een hulpmiddel in een antwoord is aangeroepen. |
| Geschatte kosten | Wat LiteLLM berekent op basis van de prijs per token van elk model, in Amerikaanse dollars. Dit is een schatting; de factuur van de leverancier is leidend. |
| Verwachte kosten | De kosten tot nu toe in de lopende maand, doorgetrokken naar de hele maand naar rato van het aantal dagen. |
| Taak | Eén opdracht in een app: een vertaling, een vereenvoudiging, een document anonimiseren, een upload in Alt-teksten, een afgeronde opname in Transcriptie of één keer een Office-document maken of wijzigen vanuit de chat. |
| Duur van een taak | Van starten tot klaar, inclusief wachten in de rij. Bij Office-documenten de duur van het verzoek; bij Transcriptie wordt geen duur gemeten. |
| Gebruikers per dag (som) | Verschillende gebruikers per dag, opgeteld over de periode. Iemand die op drie dagen een taak start, telt drie keer. |
| Aanroep van een hulpmiddel | Eén keer dat de orkestrator een hulpmiddel van GovChat Admin gebruikt om een vraag te beantwoorden. Een aanroep is mislukt als het hulpmiddel een fout teruggaf (status 400 of hoger); de foutcode staat erbij, bijvoorbeeld `SOURCE_UNAVAILABLE` als de bron niet bereikbaar was. Een aanroep met een ongeldig token telt niet mee. |
| Responstijd | Van het tijdstip van de vraag tot het tijdstip waarop het volledige antwoord is opgeslagen, inclusief hulpmiddelen. Mediaan en 95e percentiel zijn afgerond naar boven op een vaste stap (2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180 of 300 seconden). |

Een maand loopt in Nederlandse tijd. De cijfers worden hooguit vijf minuten bewaard; daarna telt de pagina opnieuw.

![Het blok Apps buiten de chat met taken, mislukte taken, gebruikers en duur per app](img/gebruik-apps.png)

![Het blok Hulpmiddelen van de assistent met geslaagde en mislukte aanroepen, foutcodes en duur per hulpmiddel](img/gebruik-hulpmiddelen.png)

## Exporteren als CSV

Met **Deze maand als CSV** of **Alle maanden als CSV** download je de cijfers. Het bestand gebruikt een puntkomma als scheidingsteken en een komma voor decimalen, zodat het in een Nederlandse Excel direct goed opent. Per regel staat het onderdeel (totaal, een app, een hulpmiddel of een model), de soort, de maand en de bijbehorende aantallen. Groepen die te klein zijn, staan erin als *te klein*.

## Wat er wel en niet wordt gebruikt

Voor het verwerkingsregister:

- De aantallen voor gebruikers, gesprekken, apps en hulpmiddelen komen uit de gesprekkendatabase van LibreChat (MongoDB). Per bericht gebruikt de telling alleen: het tijdstip, of het een vraag is, het gesprek-id, de app, de namen van gebruikte hulpmiddelen en het gebruikers-id.
- Het gebruikers-id en het gesprek-id dienen alleen om te tellen hoeveel **verschillende** gebruikers en gesprekken er zijn. Ze blijven in de database: GovChat Admin krijgt alleen het aantal.
- De tekst van vragen en antwoorden wordt niet opgevraagd. Namen, e-mailadressen en titels van gesprekken ook niet.
- De tokens en kosten komen uit LiteLLM, dat ze al per dag en per model optelt. Daar zitten geen gebruikersgegevens in.
- Voor de responstijd gebruikt de telling per antwoord het tijdstip, het model en het tijdstip van de vraag waar het antwoord bij hoort. Voor uploads alleen het tijdstip, de grootte en het soort bestand uit de collectie `files`; geen bestandsnamen of inhoud.
- GovChat Admin slaat geen uitkomsten uit de gesprekkendatabase op schijf op.
- **Apps buiten de chat** telt het beheerpaneel zelf, omdat die apps in het beheerpaneel draaien. Per dag en per app bewaart het alleen tellingen in `private/app-usage.json` (400 dagen). Verschillende gebruikers telt het met een HMAC van het gebruikers-id met een willekeurige waarde die alleen in het geheugen staat en elke dag wisselt; het id en de HMAC komen niet op schijf. Na een herstart begint de telling van verschillende gebruikers voor die dag opnieuw, zodat het aantal dan iets te laag kan zijn.
- **Hulpmiddelen van de assistent** telt het beheerpaneel ook zelf, op het moment dat de orkestrator een hulpmiddel aanroept. Per dag en per hulpmiddel bewaart het alleen het aantal aanroepen, geslaagd en mislukt, de foutcodes en de duur in vakjes, in `private/tool-calls.json` (400 dagen). De vraag, de parameters, het antwoord en de gebruiker worden niet bewaard. Er is daarom ook geen groepsgrens nodig: de telling zegt niets over wie het hulpmiddel gebruikte.
- **Minimale groepsgrootte.** Een maand, app of hulpmiddel met minder verschillende gebruikers dan de ingestelde grens (standaard 5) toont geen aantallen, alleen *te klein*. Zo kun je niet herleiden wat één collega deed. Dezelfde grens geldt voor de [waardering](inzicht-waardering.md).

## Koppelen

De pagina heeft twee koppelingen nodig. Beide maak je met een migratie, waarna je het beheerpaneel opnieuw aanmaakt:

```sh
make migraties FASE=na-start
docker compose up -d --force-recreate govchat-overlay-admin
```

1. **De gesprekkendatabase**, met hetzelfde leesaccount als de waardering (`GOVCHAT_INSIGHTS_MONGO_URI`, migratie `20261217-inzicht-leesaccount`). Zonder dit account toont de pagina een uitleg in plaats van cijfers. Zie [waardering van antwoorden](inzicht-waardering.md#koppelen-aan-de-gesprekkendatabase). Voor de uploads heeft het account ook leesrecht op de collectie `files` nodig; de migratie `20261219-inzicht-uploads` voegt dat toe aan een bestaand account. Zonder dat recht toont de pagina alles behalve de uploads.
2. **De kosten uit LiteLLM**, met een eigen sleutel (`GOVCHAT_USAGE_LITELLM_KEY`). De migratie `20261218-gebruik-kostensleutel` maakt in LiteLLM een gebruiker `govchat-inzicht` aan met de rol *proxy_admin_viewer* en een sleutel voor die gebruiker. Die rol mag de beheergegevens van LiteLLM lezen, maar niets wijzigen en geen model aanroepen. Zonder deze sleutel toont de pagina alles behalve de kosten.

Gebruik voor `GOVCHAT_USAGE_LITELLM_KEY` nooit `LITELLM_MASTER_KEY` of `LITELLM_API_KEY`: de eerste mag alles, met de tweede kan iemand modellen aanroepen.

## Instellingen

De instellingen staan onderaan de pagina. Wat je daar opslaat, gaat voor de waarde in `.env` en werkt zonder herstart. De koppelingen staan alleen in `.env`.

| Omgevingsvariabele | Standaard | Wat het doet |
| --- | --- | --- |
| `GOVCHAT_USAGE_INSIGHTS_ENABLED` | `true` | Het overzicht aan of uit. |
| `GOVCHAT_USAGE_INSIGHTS_MONTHS` | `12` | Hoeveel maanden het overzicht terugkijkt (1 tot en met 36). |
| `GOVCHAT_INSIGHTS_MIN_GROUP` | `5` | Minimale groepsgrootte (2 tot en met 100); geldt ook voor de waardering. |
| `GOVCHAT_USAGE_SLOW_FACTOR` | `150` | Procent: een model is *Trager* als de mediane responstijd deze week minstens zoveel procent is van die in de vier weken ervoor, met minstens 20 antwoorden in beide perioden. |
| `GOVCHAT_USAGE_TARGET_USERS` | `0` | Aantal medewerkers met toegang, voor het percentage adoptie. `0` toont geen percentage. |
| `GOVCHAT_USAGE_MONTHLY_BUDGET` | `0` | Maandbudget voor de taalmodellen in dollar. `0` zet de budgetmeter uit. |
| `GOVCHAT_USAGE_LITELLM_KEY` | leeg | Leessleutel voor de kosten in LiteLLM. Alleen via `.env`. |
| `GOVCHAT_INSIGHTS_MONGO_URI` | leeg | Adres van de gesprekkendatabase met het leesaccount. Alleen via `.env`. |

## Grenzen

- De kosten tellen alle verzoeken via LiteLLM mee, ook die van apps zoals de Vertaler en van achtergrondtaken zoals het verwerken van documenten. Ze zijn daarom niet per app uit te splitsen.
- Een hulpmiddel telt alleen als LibreChat het in het antwoord heeft vastgelegd. Hulpmiddelen die n8n achter de orkestrator aanroept zonder dat LibreChat ze ziet, staan er niet bij.
- De apps met een eigen scherm (Vertaler, Versimpelaar, Anonimiseren, Transcriptie) houden geen gesprekken bij in LibreChat en staan daarom niet onder *Per app*, maar onder *Apps buiten de chat*. Hun kosten zie je bij het model. De tellingen van *Apps buiten de chat* beginnen bij het bijwerken naar de versie die ze invoerde.
- *Hulpmiddelen van de assistent* telt alleen hulpmiddelen die via GovChat Admin lopen. Hulpmiddelen die n8n zelf uitvoert, zoals de kennisbank, staan bij *Per hulpmiddel* (als LibreChat ze vastlegt) en niet hier. De telling begint bij het bijwerken naar de versie die hem invoerde.
- De responstijd is wat de gebruiker ervaart, niet alleen de snelheid van het model: een antwoord met veel hulpmiddelen duurt langer. Een stijging kan dus ook komen doordat medewerkers zwaardere vragen stellen.

## Limieten per gebruiker of afdeling

Het maandbudget hierboven gaat over de kosten van de hele organisatie en houdt niemand tegen. Wil je begrenzen wat één gebruiker of afdeling mag gebruiken, stel dan [limieten](limieten.md) in: een aantal vragen en afbeeldingen per dag en per maand, per gebruiker, per groep uit de identiteitsprovider en per model.

## Signalen

Vier onderdelen van deze pagina geven ook een signaal op de pagina [Signalering](signalering.md), en daarmee desgewenst een melding: het maandbudget (bij een verwachte of echte overschrijding), een model dat trager wordt, een app waarin 20% of meer van de taken mislukt (minstens 10 taken in 7 dagen), en een hulpmiddel waarvan 20% of meer van de aanroepen mislukt (minstens 10 aanroepen in 7 dagen).
- Verwijdert een gebruiker een gesprek, dan telt het daarna niet meer mee.
