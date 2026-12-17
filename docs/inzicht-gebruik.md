# Gebruik en kosten per maand

Wie moet verantwoorden wat GovChat-NL kost en oplevert, wil weten hoeveel medewerkers het gebruiken, waarvoor, en wat dat per maand kost. In GovChat Admin staat dat onder **Inzicht → Gebruik**, zonder technische hulp en zonder één gesprek te lezen. Met één klik download je het overzicht als CSV voor een rapportage.

Dit overzicht is bedoeld voor bestuur en budget. Technische cijfers voor de eigen monitoring (antwoordtijden, foutpercentages) horen bij de metrics van het platform, niet hier.

## Wat je ziet

Kies bovenaan een maand. Je ziet dan:

- **Kerncijfers**: het aantal actieve gebruikers, het aantal gesprekken, het aantal gestelde vragen en de geschatte kosten, met het verschil met de vorige maand. Voor de lopende maand staat er geen vergelijking, omdat die maand nog niet compleet is.
- **Per maand**: dezelfde cijfers voor alle maanden in het overzicht onder elkaar.
- **Per app**: hoeveel gebruikers, gesprekken en vragen er in de chat en in het Beleidskompas waren.
- **Per hulpmiddel**: hoeveel gebruikers een hulpmiddel (zoals de kennisbank of het nieuws) gebruikten en hoe vaak.
- **Per model**: het aantal verzoeken, de invoer- en uitvoertokens en de geschatte kosten per model.

Wat de begrippen betekenen:

| Begrip | Betekenis |
| --- | --- |
| Actieve gebruiker | Iemand die in die maand minstens één vraag stelde. |
| Gesprek | Een gesprek waarin in die maand minstens één vraag is gesteld. Een gesprek dat over twee maanden loopt, telt in beide maanden mee. |
| Vraag | Een bericht van een gebruiker. |
| Keer gebruikt | Hoe vaak een hulpmiddel in een antwoord is aangeroepen. |
| Geschatte kosten | Wat LiteLLM berekent op basis van de prijs per token van elk model, in Amerikaanse dollars. Dit is een schatting; de factuur van de leverancier is leidend. |

Een maand loopt in Nederlandse tijd. De cijfers worden hooguit vijf minuten bewaard; daarna telt de pagina opnieuw.

## Exporteren als CSV

Met **Deze maand als CSV** of **Alle maanden als CSV** download je de cijfers. Het bestand gebruikt een puntkomma als scheidingsteken en een komma voor decimalen, zodat het in een Nederlandse Excel direct goed opent. Per regel staat het onderdeel (totaal, een app, een hulpmiddel of een model), de soort, de maand en de bijbehorende aantallen. Groepen die te klein zijn, staan erin als *te klein*.

## Wat er wel en niet wordt gebruikt

Voor het verwerkingsregister:

- De aantallen voor gebruikers, gesprekken, apps en hulpmiddelen komen uit de gesprekkendatabase van LibreChat (MongoDB). Per bericht gebruikt de telling alleen: het tijdstip, of het een vraag is, het gesprek-id, de app, de namen van gebruikte hulpmiddelen en het gebruikers-id.
- Het gebruikers-id en het gesprek-id dienen alleen om te tellen hoeveel **verschillende** gebruikers en gesprekken er zijn. Ze blijven in de database: GovChat Admin krijgt alleen het aantal.
- De tekst van vragen en antwoorden wordt niet opgevraagd. Namen, e-mailadressen en titels van gesprekken ook niet.
- De tokens en kosten komen uit LiteLLM, dat ze al per dag en per model optelt. Daar zitten geen gebruikersgegevens in.
- GovChat Admin slaat geen uitkomsten op schijf op.
- **Minimale groepsgrootte.** Een maand, app of hulpmiddel met minder verschillende gebruikers dan de ingestelde grens (standaard 5) toont geen aantallen, alleen *te klein*. Zo kun je niet herleiden wat één collega deed. Dezelfde grens geldt voor de [waardering](inzicht-waardering.md).

## Koppelen

De pagina heeft twee koppelingen nodig. Beide maak je met een migratie, waarna je het beheerpaneel opnieuw aanmaakt:

```sh
make migraties FASE=na-start
docker compose up -d --force-recreate govchat-overlay-admin
```

1. **De gesprekkendatabase**, met hetzelfde leesaccount als de waardering (`GOVCHAT_INSIGHTS_MONGO_URI`, migratie `20261217-inzicht-leesaccount`). Zonder dit account toont de pagina een uitleg in plaats van cijfers. Zie [waardering van antwoorden](inzicht-waardering.md#koppelen-aan-de-gesprekkendatabase).
2. **De kosten uit LiteLLM**, met een eigen sleutel (`GOVCHAT_USAGE_LITELLM_KEY`). De migratie `20261218-gebruik-kostensleutel` maakt in LiteLLM een gebruiker `govchat-inzicht` aan met de rol *proxy_admin_viewer* en een sleutel voor die gebruiker. Die rol mag de beheergegevens van LiteLLM lezen, maar niets wijzigen en geen model aanroepen. Zonder deze sleutel toont de pagina alles behalve de kosten.

Gebruik voor `GOVCHAT_USAGE_LITELLM_KEY` nooit `LITELLM_MASTER_KEY` of `LITELLM_API_KEY`: de eerste mag alles, met de tweede kan iemand modellen aanroepen.

## Instellingen

De instellingen staan onderaan de pagina. Wat je daar opslaat, gaat voor de waarde in `.env` en werkt zonder herstart. De koppelingen staan alleen in `.env`.

| Omgevingsvariabele | Standaard | Wat het doet |
| --- | --- | --- |
| `GOVCHAT_USAGE_INSIGHTS_ENABLED` | `true` | Het overzicht aan of uit. |
| `GOVCHAT_USAGE_INSIGHTS_MONTHS` | `12` | Hoeveel maanden het overzicht terugkijkt (1 tot en met 36). |
| `GOVCHAT_INSIGHTS_MIN_GROUP` | `5` | Minimale groepsgrootte (2 tot en met 100); geldt ook voor de waardering. |
| `GOVCHAT_USAGE_LITELLM_KEY` | leeg | Leessleutel voor de kosten in LiteLLM. Alleen via `.env`. |
| `GOVCHAT_INSIGHTS_MONGO_URI` | leeg | Adres van de gesprekkendatabase met het leesaccount. Alleen via `.env`. |

## Grenzen

- De kosten tellen alle verzoeken via LiteLLM mee, ook die van apps zoals de Vertaler en van achtergrondtaken zoals het verwerken van documenten. Ze zijn daarom niet per app uit te splitsen.
- Een hulpmiddel telt alleen als LibreChat het in het antwoord heeft vastgelegd. Hulpmiddelen die n8n achter de orkestrator aanroept zonder dat LibreChat ze ziet, staan er niet bij.
- De apps met een eigen scherm (Vertaler, Versimpelaar, Anonimiseren, Transcriptie) houden geen gesprekken bij in LibreChat en staan daarom niet onder *Per app*; hun kosten zie je wel bij het model.
- Verwijdert een gebruiker een gesprek, dan telt het daarna niet meer mee.
