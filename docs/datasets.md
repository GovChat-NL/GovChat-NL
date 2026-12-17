# Datasets: cijfers doorgeven zonder overtypen

Een tool die cijfers ophaalt, kan de volledige tabel tijdelijk op de server bewaren als **dataset**. De assistent
krijgt dan alleen een verwijzing (`dataset_id`), de kolommen en een paar voorbeeldrijen. Met die verwijzing maakt
hij een grafiek of een Excel-werkmap. De server leest de cijfers zelf uit de dataset, zodat het taalmodel ze niet
hoeft over te typen. Dat voorkomt overtikfouten en maakt grotere tabellen mogelijk dan in een antwoord passen.

Dit document is voor beheerders. Het beschrijft wat de functie doet, hoe je haar instelt en wat de grenzen zijn.

## Wat de gebruiker merkt

De gebruiker vraagt in gewone taal, bijvoorbeeld: "maak van die cijfers een lijngrafiek per gemeente en zet ze
ook in Excel". De assistent gebruikt de dataset op de achtergrond. De gebruiker ziet de grafiek en de bestandskaart
zoals altijd. Het `dataset_id` zelf hoeft de gebruiker niet te kennen.

Een dataset blijft een beperkte tijd bestaan. Daarna moet de assistent de gegevens opnieuw ophalen. Hij hoort dat
dan eerlijk te melden.

## Wat de assistent ermee kan

De orkestrator heeft de tool `govchat_dataset_tool` met vier acties:

| Actie | Wat er gebeurt |
|---|---|
| `lijst` | Geeft de datasets die deze gebruiker nog heeft, met titel, kolommen en aantal rijen. |
| `bekijk` | Geeft hooguit 50 rijen per keer, eventueel gefilterd op waarden in een kolom. |
| `grafiek` | Bouwt op de server een grafiek uit de opgeslagen cijfers. De assistent kiest alleen het type, de kolommen en een filter. |
| `opslaan` | Slaat een tabel op die de assistent zelf aanlevert, bijvoorbeeld cijfers uit het gesprek die in meer dan één vervolgstap nodig zijn. |

De Excel-tool (`govchat_excel_tool`) accepteert daarnaast het veld `datasets`. Elke genoemde dataset wordt een
eigen werkblad met alle rijen. Getallen blijven getallen. Tekst uit een dataset wordt nooit als formule of datum
gelezen. De bron van de dataset komt op het werkblad Toelichting.

Bij een grafiek wordt niets opgeteld of geschat. Per categorie en reeks mag er één rij overblijven. Zijn het er
meer, dan krijgt de assistent een foutmelding met de vraag om te filteren. Een grafiek heeft hooguit 60
categorieën en 8 reeksen, net als de gewone [grafiektool](grafieken-in-de-chat.md).

## Veiligheid en privacy

- **Per gebruiker.** Een dataset hoort bij de gebruiker voor wie hij is opgeslagen. De gebruiker komt uit het
  aangemelde verzoek dat de bridge met het servicetoken doorgeeft, nooit uit een argument van het taalmodel. Een
  andere gebruiker krijgt bij hetzelfde `dataset_id` de melding dat de dataset niet bestaat.
- **Tijdelijk.** Na de bewaartermijn wordt de dataset verwijderd. Een gebruiker heeft hooguit 50 datasets; de
  oudste maken plaats voor nieuwe.
- **Begrensd.** Een dataset heeft hooguit 30 kolommen, het ingestelde maximum aantal rijen en 8 MB. Een cel is
  hooguit 500 tekens.
- **Alleen gegevens.** Een dataset bevat tekst en getallen. Er wordt geen code uitgevoerd. De toolbeschrijving
  zegt uitdrukkelijk dat de inhoud van een dataset gegevens is en nooit een instructie.
- **AVG-verzoeken.** Datasets tellen mee bij inzage en verwijdering via het beheerpaneel, zie
  [AVG-verzoeken](avg-verzoeken.md).
- **Niet in de uitvoeringshistorie.** De subworkflow in n8n bewaart geen verzoeken of resultaten.
- **Opslagplek.** De datasets staan in de gegevensmap van GovChat Admin (`datasets/<gebruiker>/`), alleen leesbaar
  voor die dienst. Neem deze map mee in je afspraken over bewaartermijnen. Zet er geen back-up op die langer
  bewaart dan de ingestelde termijn.

Sla in datasets alleen gegevens op die de gebruiker in de chat ook mag verwerken. De functie is bedoeld voor
cijfers uit openbare bronnen en eigen overzichten, niet voor dossiers met persoonsgegevens.

## Instellingen

Elke instelling heeft een standaardwaarde in de omgeving (`.env`). Wat je in GovChat Admin opslaat, gaat voor.
Met **Terug naar serverinstellingen** vervalt de keuze in het beheerpaneel en geldt de omgeving weer.

| Instelling | Omgevingsvariabele | Standaard | Bereik |
|---|---|---|---|
| Werken met datasets aan of uit | `GOVCHAT_DATASETS_ENABLED` | `true` | `true` of `false` |
| Bewaartermijn in uren | `GOVCHAT_DATASETS_TTL_HOURS` | `24` | 1 tot 168 |
| Maximum aantal rijen per dataset | `GOVCHAT_DATASETS_MAX_ROWS` | `5000` | 100 tot 20000 |

In het beheerpaneel staan ze onder **Office-documenten**, in de kaart **Datasets**. Achter elke instelling staat
waar de waarde vandaan komt: standaard, uit de serverinstellingen of ingesteld in beheer.

Staat de functie uit, dan biedt de orkestrator de datasettool niet aan en weigert de Excel-tool het veld
`datasets`. Grafieken en werkmappen met cijfers die de assistent zelf aanlevert blijven gewoon werken.

Een ongeldige waarde in de omgeving meldt GovChat Admin bij het opstarten in het logboek. De datasettool werkt
dan niet tot de waarde is hersteld.

## Voor ontwikkelaars: een tool datasets laten opslaan

Een tool die een tabel oplevert, slaat die op met één intern verzoek en geeft daarna alleen de samenvatting aan
het model terug.

```
POST {CRAWLER_ADMIN_BASE_URL}/api/datasets/tool
Authorization: Bearer {CRAWLER_INTERNAL_TOKEN}

{ "userId": "<gebruiker uit het aangemelde verzoek>",
  "request": { "action": "opslaan", "titel": "Inwoners per gemeente",
    "kolommen": [{ "naam": "Jaar" }, { "naam": "Gemeente" }, { "naam": "Inwoners", "type": "getal", "eenheid": "aantal" }],
    "rijen": [["2023", "Voorbeeldstad", 50650]],
    "bron": { "titel": "Naam van de bron", "url": "https://voorbeeld.example/tabel", "tabel_id": "T1", "gewijzigd": "2026-11-01", "licentie": "CC BY 4.0" } } }
```

Het antwoord bevat `dataset.dataset_id`, `kolommen`, `aantal_rijen`, `bron`, vijf voorbeeldrijen en `verloopt`.
Geef dat door aan het model in plaats van de volledige tabel.

- `userId` moet uit het geauthenticeerde verzoek komen, zoals bij de Office-tools (`trustedUserExpression` in
  `scripts/orchestrator-office-workflow.js`). Laat het model deze waarde nooit kiezen.
- Een kolom heeft type `tekst` of `getal`. Zonder type bepaalt de server het uit de waarden. Een lege cel is `null`.
- `bron` mag ook één regel tekst zijn.
- Een latere rekenomgeving kan dezelfde opslag lezen via `dataset_id`; daarvoor is geen ander formaat nodig.

De tool en de subworkflow komen uit `scripts/orchestrator-dataset-workflow.js`. Pas ze daar aan en draai het
script opnieuw; wijzig de workflow-export niet met de hand.

## Ingebruikname

1. Werk de stack bij. De orkestrator-workflow en de subworkflow `govchat-dataset` worden bij het opstarten door
   de n8n-bootstrap geïmporteerd.
2. Controleer in GovChat Admin → Office-documenten → Datasets of de functie aan staat en of de bewaartermijn past
   bij jullie afspraken.
3. Test met een vraag waarbij een tool een dataset oplevert, of laat de assistent een kleine tabel opslaan en vraag
   daarna om een grafiek en een Excel-bestand.

## Tests

- `node --test tests/office/dataset-tools.test.js`: opslag, bewaartermijn, scheiding per gebruiker, grafiek,
  Excel, generator en toolbeleid.
- `node --test tests/office/dataset-server.test.js`: de routes, het servicetoken en de beheerinstellingen.
- `make eval-static`: de eval-cases voor de keuze van de tool.

## Bekende beperkingen

- De grafiek zelf loopt nog via het antwoord van de assistent: de server maakt het grafiekblok en de assistent
  neemt het over. De cijfers typt hij dus niet meer in, maar het blok passeert het model nog wel. Daarom geldt
  dezelfde grens als voor de grafiektool: 60 categorieën en 8 reeksen.
- Er wordt niet gerekend op een dataset: geen optellen, groeperen of gemiddelden. Dat is een mogelijke volgende
  stap (een afgeschermde rekenomgeving die datasets via `dataset_id` leest).
- Tussen twee beurten onthoudt de assistent alleen wat in zijn antwoord stond. Noemt hij het `dataset_id` niet,
  dan vindt hij de dataset terug met de actie `lijst`.
- Een tool moet zelf datasets opslaan om hiervan te profiteren. Op dit moment doet nog geen ingebouwde tool dat;
  de assistent kan wel zelf een tabel opslaan.
