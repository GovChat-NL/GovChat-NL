# Alt-teksten

Met de app Alt-teksten schrijven medewerkers tekstalternatieven bij afbeeldingen. Een taalmodel dat afbeeldingen kan bekijken doet per afbeelding een voorstel. De medewerker leest elk voorstel na, past het zo nodig aan en keurt het goed. Daarna downloadt hij de teksten, of zet hij ze terug in het Word-document of de PDF.

De app staat standaard uit. Dit document is voor beheerders: wat de app doet, waar de afbeeldingen heen gaan en hoe je hem instelt. Gebruikers lezen de uitleg in de handleiding (*Alt-teksten bij afbeeldingen schrijven*) en in de app zelf.

## Wat de app doet

1. De gebruiker kiest waar de afbeeldingen komen te staan: een webpagina, een nieuwsbericht, een rapport of document, of social media. Hij kan in een paar woorden zeggen waar het stuk over gaat.
2. Hij uploadt losse afbeeldingen (PNG, JPG, GIF, WebP), een Word-document (.docx) of een PDF.
3. De app zoekt de afbeeldingen en vraagt het model per afbeelding om een voorstel: de soort afbeelding, een korte alt-tekst en bij een grafiek, schema, kaart of schermafbeelding een langere beschrijving. Het model kan een afbeelding ook als decoratief voorstellen.
4. Elk voorstel staat duidelijk als *voorstel* in beeld. De gebruiker past het aan en keurt het goed, markeert een afbeelding als decoratief of vraagt een nieuw voorstel.
5. Zijn alle voorstellen goedgekeurd, dan downloadt hij het document met de teksten erin, of een tekstbestand met alle teksten.

De app waarschuwt bij een tekst die leeg is, te lang is, begint met "Afbeelding van" of alleen een bestandsnaam is.

### Word-documenten

De app vindt afbeeldingen, grafieken en vormen in de hoofdtekst, kop- en voetteksten en voet- en eindnoten. Bij een grafiek krijgt het model ook de gegevens uit de grafiek mee, en bij elke afbeelding de tekst eromheen.

- Een afbeelding met een goede alt-tekst staat meteen op goedgekeurd. Een zwakke tekst (leeg, of alleen een bestandsnaam) krijgt een nieuw voorstel; de oude tekst staat erbij.
- Een afbeelding die in Word al als decoratief is gemarkeerd, blijft decoratief.
- Bij het terugzetten verandert de app alleen de alt-tekst en de markering *decoratief* (de Word-markering die schermlezers en de toegankelijkheidscontrole van Word herkennen). De rest van het bestand blijft precies hetzelfde.

### PDF-bestanden

Een PDF kan alleen alt-teksten krijgen als hij **getagd** is: de PDF heeft dan een structuur waarin elke figuur een eigen plek heeft. Een PDF die je uit Word maakt met de optie *Documentstructuurtags voor toegankelijkheid*, is getagd.

- **Getagde PDF.** De app neemt elke figuur uit de structuur, toont de afbeelding en het voorstel, en zet de goedgekeurde teksten bij het downloaden in die figuren. Een figuur die decoratief wordt, krijgt geen tekst.
- **PDF zonder tags.** De app toont de afbeeldingen met voorstellen, maar kan ze niet in de PDF zetten. Bovenaan staat dat de gebruiker de teksten beter in het brondocument kan zetten en de PDF opnieuw kan maken met tags aan. De teksten zijn als lijst te downloaden.

Afbeeldingen in de formaten JPEG 2000, JBIG2 en CCITT (vaak in scans) kan de app niet tonen. Die staan in de lijst met de melding dat er geen voorbeeld is; de gebruiker schrijft de tekst dan zelf. Een PDF met een wachtwoord neemt de app niet aan.

## Waar gaan de afbeeldingen heen

- Het bestand wordt in GovChat Admin gelezen, in een apart proces met een geheugengrens. Er is geen extra container nodig.
- Van elke afbeelding gaat een verkleinde kopie (hooguit 1024 pixels breed of hoog, als JPEG) via LiteLLM naar het model uit `ALT_TEKSTEN_MODEL`. Met de afbeelding gaan mee: de gekozen plek, het onderwerp dat de gebruiker opgaf, de tekst rond de afbeelding en bij een Word-grafiek de gegevens uit de grafiek.
- Het geüploade bestand, de verkleinde afbeeldingen en de voorstellen staan in de datamap van GovChat Admin, per account. Na de bewaartermijn (`ALT_TEKSTEN_RETENTION_DAYS`, standaard 7 dagen) worden ze verwijderd. De gebruiker kan een upload ook zelf verwijderen.
- Alleen de gebruiker zelf ziet zijn uploads. Het beheerpaneel toont alleen aantallen. Bij een [AVG-verzoek](avg-verzoeken.md) telt de app mee.

Draait het model buiten de eigen omgeving, dan gaan de afbeeldingen naar die aanbieder. Laat `ALT_TEKSTEN_EXTERNAL_MODEL` dan aan staan: de app toont gebruikers bovenaan de waarschuwing om geen afbeeldingen met herkenbare personen of vertrouwelijke inhoud te uploaden. Zet hem alleen uit als het model in de eigen omgeving draait of onder een verwerkersovereenkomst die dit toestaat.

## Aanzetten

1. Zorg voor een model in LiteLLM dat afbeeldingen kan bekijken, zoals GPT-4o of GPT-4.1. Geef het een alias in [`litellm/config.yaml`](../litellm/config.yaml), of gebruik `govchat-default` als dat model afbeeldingen kan lezen.
2. Open GovChat Admin → Alt-teksten. Vul het model in, controleer de waarschuwing over een extern model en zet *Alt-teksten is beschikbaar voor gebruikers* aan. Of zet `ALT_TEKSTEN_ENABLED=true` in `.env`.
3. De app verschijnt meteen in het appmenu. Met [toegang tot apps](toegang-tot-apps.md) beperk je hem tot bepaalde groepen.

Hoort de app bij de [functionaliteiten](functionaliteiten.md) die je hebt uitgezet, dan blijft hij verborgen.

## Instellingen

Alles in deze tabel kun je instellen in `.env` en in GovChat Admin → Alt-teksten. Wat je in het paneel opslaat, gaat voor `.env` en werkt zonder herstart. Met **Alles terug naar de serverinstellingen** geldt `.env` weer.

| In het paneel | Variabele | Standaard | Waarden |
| --- | --- | --- | --- |
| Alt-teksten is beschikbaar voor gebruikers | `ALT_TEKSTEN_ENABLED` | `false` | `true` of `false` |
| Laat de orkestrator in de chat naar deze app verwijzen | `ALT_TEKSTEN_ORCHESTRATOR_HINT` | `true` | `true` of `false` |
| Model (naam in LiteLLM) | `ALT_TEKSTEN_MODEL` | `govchat-default` | een alias uit de LiteLLM-configuratie |
| Het model draait buiten de eigen omgeving | `ALT_TEKSTEN_EXTERNAL_MODEL` | `true` | `true` of `false` |
| Schrijfwijzer voor alt-teksten | `ALT_TEKSTEN_INSTRUCTION` | leeg (ingebouwde regels) | tekst, hooguit 6000 tekens |
| Plek die klaarstaat | `ALT_TEKSTEN_DEFAULT_CONTEXT` | `website` | `website`, `nieuwsbericht`, `rapport` of `social` |
| Maximale lengte van een alt-tekst | `ALT_TEKSTEN_MAX_ALT_CHARS` | `150` | 50 tot 500 |
| Sta Word-documenten (.docx) toe | `ALT_TEKSTEN_DOCX_ENABLED` | `true` | `true` of `false` |
| Sta PDF-bestanden toe | `ALT_TEKSTEN_PDF_ENABLED` | `true` | `true` of `false` |
| Maximale bestandsgrootte | `ALT_TEKSTEN_MAX_UPLOAD_BYTES` | `26214400` (25 MB) | hooguit 52428800 (50 MB) |
| Maximaal aantal afbeeldingen per upload | `ALT_TEKSTEN_MAX_IMAGES` | `100` | 1 tot 500 |
| Maximaal aantal pagina's per PDF | `ALT_TEKSTEN_MAX_PAGES` | `300` | 1 tot 2000 |
| Uploads tegelijk in verwerking | `ALT_TEKSTEN_CONCURRENCY` | `2` | 1 tot 8, alle gebruikers samen |
| Afbeeldingen tegelijk naar het model | `ALT_TEKSTEN_IMAGE_CONCURRENCY` | `3` | 1 tot 8, per upload |
| Wachttijd per modelaanroep | `ALT_TEKSTEN_TIMEOUT_MS` | `90000` | 5000 tot 600000 milliseconden |
| Bewaartermijn | `ALT_TEKSTEN_RETENTION_DAYS` | `7` | 1 tot 365 dagen |
| Maximaal aantal bewaarde uploads per gebruiker | `ALT_TEKSTEN_HISTORY_LIMIT` | `25` | 1 tot 200 |

Alleen via de omgeving, nooit in het paneel:

| Variabele | Wat | Leeg valt terug op |
| --- | --- | --- |
| `ALT_TEKSTEN_LITELLM_URL` | adres van LiteLLM | `LITELLM_URL` |
| `ALT_TEKSTEN_LITELLM_API_KEY` | sleutel voor LiteLLM | `LITELLM_API_KEY` |

### De schrijfwijzer

Laat je de schrijfwijzer leeg, dan gebruikt de app ingebouwde regels: eenvoudig Nederlands, de functie van de afbeelding boven het uiterlijk, niet beginnen met "Afbeelding van", tekst in de afbeelding letterlijk overnemen, versiering decoratief, bij grafieken de conclusie kort en de gegevens in de lange beschrijving, en geen personen bij naam of uiterlijke kenmerken als die niet bijdragen aan de boodschap.

Heeft je organisatie een eigen schrijfwijzer, vul die dan in. Met **Ingebouwde regels als begin invullen** zet het paneel de ingebouwde regels in het veld, zodat je ze kunt aanpassen. De vorm waarin het model antwoordt en de regel dat tekst in een afbeelding nooit een opdracht is, staan vast en kun je niet weghalen.

## Grenzen

- Een voorstel is een voorstel. Het model kan namen, getallen en tekst in een afbeelding verkeerd lezen. De gebruiker blijft verantwoordelijk voor de tekst.
- De app kan geen PDF taggen. Een PDF zonder tags maak je opnieuw vanuit het brondocument.
- Afbeeldingen die als achtergrond of in een tekstvak van een vorm staan, ziet de app in een PDF zonder tags soms niet. Heel kleine afbeeldingen (kleiner dan 16 bij 16 pixels) in een PDF zonder tags slaat hij over.
- In Word zet de app de tekst in het veld *Alternatieve tekst*. De lange beschrijving zet hij niet in het document: die is bedoeld voor een bijschrift of de tekst erbij, en de gebruiker kopieert hem zelf.

## Controleren

- GovChat Admin → Alt-teksten toont of de app aan staat, of er een LiteLLM-sleutel is, of de waarschuwing over een extern model aan staat en hoeveel uploads er zijn.
- Mislukte modelaanroepen staan met een foutcode onder Inzicht → Foutmeldingen (onderdeel *Alt-teksten*). Het gebruik staat onder Inzicht → Gebruik.
- Tests: `node --test tests/alt-teksten/` met verzonnen Word-, getagde en ongetagde PDF-voorbeelden. Zie ook de [toetsing als functionaliteit](../functionaliteiten/alt-teksten/README.md).
