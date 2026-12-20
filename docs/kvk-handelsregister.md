# Bedrijfsgegevens opzoeken in het KVK Handelsregister

De assistent kan basisgegevens van een onderneming opzoeken, bijvoorbeeld bij vergunningen, subsidies,
handhaving of inkoop. De tool staat **standaard uit**. Zie ook het [overzicht van externe koppelingen](externe-koppelingen.md).

## Twee niveaus

| | Open dataset (standaard) | Eigen KVK-sleutel (optioneel) |
| --- | --- | --- |
| Bron | [Open Dataset Basis Bedrijfsgegevens](https://developers.kvk.nl/documentation/open-dataset-basis-bedrijfsgegevens-api) (`opendata.kvk.nl`) | KVK API Zoeken en Basisprofiel (`api.kvk.nl`) |
| Kosten | Gratis, geen sleutel | Betaald abonnement van de organisatie |
| Opdracht | `bedrijf` op KVK-nummer | Ook `zoeken` op naam en `profiel` op KVK-nummer |
| Gegevens | Rechtsvorm, actief of niet, startdatum, eerste twee cijfers van de postcode, SBI-codes, faillissement of surseance | Daarnaast naam, handelsnamen, inschrijfdatum, aantal werkzame personen, SBI-omschrijvingen en vestigingsplaats |
| Grenzen | Alleen rechtspersonen (zoals bv en nv), geen namen, geen eenmanszaken. Hooguit één verzoek per minuut per server | Volgens het abonnement |

Voorbeelden: `{"action":"bedrijf","kvk_nummer":"12345678"}`, `{"action":"zoeken","naam":"Voorbeeld BV","plaats":"Voorbeeldstad"}`,
`{"action":"profiel","kvk_nummer":"12345678"}`. Zonder eigen sleutel meldt de tool bij `zoeken` en `profiel` dat het
KVK-nummer nodig is.

## Persoonsgegevens en doelbinding

Een eenmanszaak hoort bij een natuurlijk persoon; de handelsnaam is vaak de naam van die persoon en het adres
vaak het woonadres. Daarom:

- De open dataset bevat geen eenmanszaken en geen namen. Zonder eigen sleutel verwerkt de tool dus geen
  persoonsgegevens.
- Met een eigen sleutel geeft de tool nooit gegevens over de eigenaar of bestuurders. Bij een eenmanszaak laat
  hij straat, huisnummer en postcode weg en toont hij alleen de plaats, met een waarschuwing.
- De toolbeschrijving zegt het model dat het geen overzicht per persoon mag samenstellen.
- Leg in je verwerkingsregister vast voor welk doel medewerkers de KVK-gegevens via de assistent gebruiken,
  zoals de beoordeling van een aanvraag. Gebruik de gegevens alleen voor dat doel. Het antwoord is een
  momentopname en geen gewaarmerkt uittreksel.

## Instellingen

| Instelling | Omgevingsvariabele | Standaard |
| --- | --- | --- |
| Aan of uit | `N8N_ORCHESTRATOR_ENABLE_KVK` | `false` |
| Maximaal aantal resultaten bij zoeken op naam (1 tot 25) | `KVK_MAX_RESULTS` | `10` |
| Eigen sleutel (alleen omgeving) | `KVK_API_KEY` | leeg |
| Adressen van de bronnen (alleen omgeving) | `KVK_OPEN_DATA_BASE_URL`, `KVK_API_BASE_URL` | `https://opendata.kvk.nl`, `https://api.kvk.nl` |

Aan of uit en het maximum stel je ook in onder GovChat Admin → Assistent en modellen; het paneel gaat voor.
De verbindingstest gebruikt met een sleutel de KVK API en anders de open dataset (let op de limiet van één verzoek
per minuut).
