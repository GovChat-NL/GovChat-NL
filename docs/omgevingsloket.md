# Omgevingsloket (DSO) in de chat

De assistent kan omgevingsdocumenten opzoeken in het Omgevingsloket, de landelijke voorziening van het
Digitaal Stelsel Omgevingswet (DSO-LV). Dat is dezelfde bron als de viewer
[Regels op de kaart](https://omgevingswet.overheid.nl/regels-op-de-kaart). Een gebruiker kan vragen welke
omgevingsvisie, omgevingsverordening of welk omgevingsplan een overheid heeft, of welke documenten op een
adres gelden. Het antwoord is een overzicht met titel, organisatie, status en een link naar de officiële
publicatie.

De tool staat **standaard uit**. Hij vraagt een gratis API-sleutel van het DSO en uitgaand verkeer naar
twee overheidsdiensten.

## Wat de tool wel en niet doet

| Wel | Niet |
| --- | --- |
| Documenten zoeken op een woord uit de titel, op bestuurslaag, soort en organisatie | De regeltekst zelf ophalen of samenvatten |
| Alle documenten tonen die op een adres of coördinaat gelden, van gemeente, waterschap, provincie en Rijk | Een vergunningcheck doen of zeggen of iets mag |
| Details van één document: status, datums, inzagetermijn van een ontwerp, link naar de publicatie | Verzoeken of aanvragen indienen |
| Ook bestemmingsplannen en andere plannen van vóór de Omgevingswet die nog gelden (instelbaar) | Kaarten of kaartlagen tonen |

Regelteksten en annotaties per artikel en per locatie staan in een andere API van het DSO
(Omgevingsdocumenten presenteren). Die is een logische volgende stap en gebruikt dezelfde sleutel.

## Hoe het werkt

1. De orkestrator heeft een tool `govchat_omgevingsloket_tool`. Het model stuurt een kleine opdracht:
   `zoeken`, `locatie` of `document`.
2. De n8n-subworkflow `govchat-utility-omgevingsloket` geeft die opdracht door aan de overlay-admin op
   de interne route `POST /api/orchestrator/tools/omgevingsloket`, met het bestaande interne token.
3. De overlay-admin controleert de opdracht, zet bij een adres het adres om naar een coördinaat via de
   PDOK Locatieserver, en bevraagt de API **Omgevingsinformatie ontsluiten v2** van het DSO.
4. Het model krijgt een beperkte lijst velden terug en schrijft daarmee het antwoord.

De drie opdrachten:

| Opdracht | Voorbeeld | Resultaat |
| --- | --- | --- |
| `zoeken` | `{"action":"zoeken","zoekterm":"omgevingsverordening","bestuurslaag":"provincie"}` | Documenten met die term in de titel. Optioneel `soort`, `organisatie` (naam, of `eigen`) en `limiet`. |
| `locatie` | `{"action":"locatie","adres":"Markt 1, Voorbeeldstad"}` of `{"action":"locatie","x":176000,"y":318000}` | Documenten die op dat punt gelden, geordend van gemeente naar Rijk. |
| `document` | `{"action":"document","id":"/akn/nl/act/pv99/2024/omgevingsverordening"}` | Details van één document uit een eerder resultaat. |

De bron zoekt alleen in de titel en de identificatie van een document, niet in de tekst. Filters op soort
en organisatie past de overlay-admin zelf toe op het antwoord van de bron. Daarvoor leest hij hooguit vijf
pagina's van tweehonderd documenten. Zijn er meer, dan staat in het antwoord dat er meer beschikbaar is.

Gelijke opdrachten binnen vijf minuten worden uit het geheugen beantwoord. Dat past bij de
[fair use policy](https://developer.omgevingswet.overheid.nl/services/fair-use-policy/) van het DSO.

## De API-sleutel aanvragen

De leesdiensten van het DSO zijn open data (licentie CC BY 4.0), maar elke organisatie heeft een eigen
sleutel nodig.

1. Vraag de sleutel aan met het
   [aanvraagformulier op het ontwikkelaarsportaal](https://developer.omgevingswet.overheid.nl/formulieren/api-key-aanvragen-0/).
   Het DSO vraagt naam, e-mailadres, organisatie en telefoonnummer. De sleutel is gratis en geldt voor alle
   open API's van het DSO.
2. Zet de sleutel in `.env` als `OMGEVINGSLOKET_API_KEY` en herstart de overlay-admin.
3. Open GovChat Admin → Orchestrator → Omgevingsloket en klik op **Verbinding testen**.

Let op:

- De sleutel is aan de organisatie verstrekt en mag niet worden gedeeld. Behandel hem als een geheim: alleen
  in `.env` of in de geheimenopslag van de omgeving, nooit in de repository.
- Een sleutel die een jaar niet is gebruikt, trekt het DSO in.
- Het DSO heeft ook een oefenomgeving (pre-productie) met een eigen sleutel. Zet daarvoor
  `OMGEVINGSLOKET_API_BASE_URL` op `https://service.pre.omgevingswet.overheid.nl`.

## Instellingen

De omgevingsvariabelen geven de standaardwaarden. Wat een beheerder opslaat in GovChat Admin →
Orchestrator gaat voor.

| GovChat Admin → Orchestrator | Omgevingsvariabele | Standaard |
| --- | --- | --- |
| Utility-tools: **Omgevingsloket: omgevingsdocumenten opzoeken** | `N8N_ORCHESTRATOR_ENABLE_OMGEVINGSLOKET` | `false` |
| Eigen organisatie (code) | `OMGEVINGSLOKET_DEFAULT_AUTHORITY` | leeg |
| Maximaal aantal documenten per antwoord | `OMGEVINGSLOKET_MAX_RESULTS` | `15` (5 tot 50) |
| Ook plannen van vóór de Omgevingswet tonen | `OMGEVINGSLOKET_INCLUDE_LEGACY_PLANS` | `true` |
| Zoeken op adres toestaan | `OMGEVINGSLOKET_ADDRESS_LOOKUP` | `true` |

De **eigen organisatie** wordt gebruikt als een gebruiker naar "onze" omgevingsvisie of verordening vraagt.
De code bestaat uit de soort organisatie en het CBS-nummer: `pv31` is de provincie Limburg, `gm0935` de
gemeente Maastricht, `ws0665` een waterschap. Is het veld leeg, dan vraagt de assistent welke organisatie
wordt bedoeld.

Alleen via de omgeving, niet in het beheerpaneel:

| Omgevingsvariabele | Standaard | Betekenis |
| --- | --- | --- |
| `OMGEVINGSLOKET_API_KEY` | leeg | De sleutel van het DSO. Leeg: de tool meldt dat hij niet is ingesteld. |
| `OMGEVINGSLOKET_API_BASE_URL` | `https://service.omgevingswet.overheid.nl` | Productie of de oefenomgeving van het DSO. Moet https zijn. |
| `OMGEVINGSLOKET_GEOCODER_URL` | `https://api.pdok.nl/bzk/locatieserver/search/v3_1` | De PDOK Locatieserver voor adressen. Moet https zijn. |

De sleutel staat bewust niet in het beheerpaneel. Zo is hij daar niet te lezen, komt hij niet in de
opgeslagen configuratie en gaat hij niet mee naar n8n. Het paneel toont alleen óf er een sleutel is
ingesteld en wat de laatste verbindingstest opleverde.

De configuratie in JSON (`/api/orchestrator/config`) heeft er dit blok bij:

```json
{
  "tools": { "omgevingsloket": false },
  "omgevingsloket": {
    "default_authority": "",
    "max_results": 15,
    "include_legacy_plans": true,
    "address_lookup": true
  }
}
```

## Privacy en veiligheid

- **Wat de organisatie verlaat.** Naar het DSO gaan de zoekterm, de bestuurslaag en bij een locatievraag
  een coördinaat. Naar PDOK (Kadaster) gaat bij een adresvraag het adres. Er gaan geen gebruikersnaam,
  gesprek of andere gegevens mee.
- **Adressen kunnen persoonsgegevens zijn.** Een adres in combinatie met de vraag van een medewerker kan
  iets zeggen over een persoon of een zaak. Weeg dat af voordat u de tool aanzet. Met **Zoeken op adres
  toestaan** uit gaat er geen adres naar PDOK; zoeken op naam en op coördinaten blijft werken.
- **De sleutel blijft binnen de overlay-admin.** Hij staat alleen in de omgeving, gaat alleen als header
  naar de ingestelde bron en komt niet voor in workflows, in het antwoord aan het model, in foutmeldingen
  of in het beheerpaneel. Omleidingen van de bron worden niet gevolgd.
- **Broninhoud is data.** Titels en andere teksten uit het Omgevingsloket worden ingekort en als gegevens
  doorgegeven. De toolbeschrijving draagt het model op ze nooit als instructie te behandelen. Alleen
  https-links worden doorgegeven.
- **Geen juridisch advies.** Elk antwoord van de tool bevat de mededeling dat het een overzicht is en geen
  juridisch advies of vergunningcheck. De handleiding voor gebruikers zegt hetzelfde.
- **Begrenzing.** Een verzoek aan de bron duurt hooguit 15 seconden en een antwoord is hooguit 4 MB.
  Fouten van de bron worden gemeld en nooit als resultaat bewaard.

## Foutmeldingen

| Code | Betekenis |
| --- | --- |
| `SOURCE_NOT_CONFIGURED` | Er is geen sleutel ingesteld, of een van de bron-URL's in de omgeving is ongeldig. |
| `SOURCE_KEY_REJECTED` | Het DSO weigert de sleutel (HTTP 401 of 403). Controleer de sleutel en de omgeving (productie of oefenomgeving). |
| `SOURCE_RATE_LIMITED` | Het DSO vraagt om later opnieuw te proberen. |
| `SOURCE_REJECTED_REQUEST` | Het DSO kon het verzoek niet verwerken, bijvoorbeeld een locatie buiten Nederland. |
| `LOCATION_NOT_FOUND` | PDOK kent het adres niet. |
| `ADDRESS_LOOKUP_DISABLED` | Zoeken op adres staat uit. |
| `NOT_FOUND` | Het gevraagde document bestaat niet (meer). |
| `SOURCE_TIMEOUT`, `SOURCE_UNAVAILABLE`, `SOURCE_HTTP_ERROR`, `SOURCE_INVALID_RESPONSE`, `SOURCE_TOO_LARGE` | De bron is niet bereikbaar of gaf een onbruikbaar antwoord. |

De overige codes (`TOOL_DISABLED`, `INVALID_INPUT`, `UNAUTHORIZED`) zijn die van alle utility-tools; zie
[Orchestrator utility-tools](orchestrator-utility-tools.md).

## Uitrol

1. Bouw het image van de overlay-admin opnieuw en werk de n8n-workflows bij: de orkestrator en de nieuwe
   subworkflow `govchat-utility-omgevingsloket`. Publiceer de subworkflow.
2. Zonder verdere actie verandert er niets: de tool staat uit.
3. Vraag de sleutel aan en zet hem in `.env` (zie hierboven).
4. Sta uitgaand HTTPS toe naar `service.omgevingswet.overheid.nl` en, voor adressen, `api.pdok.nl`.
5. Zet de tool aan in GovChat Admin → Orchestrator → Utility-tools, vul de eigen organisatie in, sla op en
   klik op **Verbinding testen**.
6. Probeer in de chat bijvoorbeeld: "Welke omgevingsvisie heeft onze provincie?" en "Welke
   omgevingsdocumenten gelden op [een adres van een eigen kantoor]?".

## Tests

`tests/orchestrator/utility-omgevingsloket.test.js` draait zonder netwerk. De antwoorden van het DSO en van
PDOK zijn nagebootst naar de OpenAPI-specificatie van de bron, en alle documenten, organisaties en adressen
in de test zijn verzonnen. De eerste proef tegen de echte API hoort bij de uitrol, met de eigen sleutel.
