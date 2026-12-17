# Algoritmeregister en AI-verordening

Dit document helpt de AI-officer bij twee dingen: een registratie in het [Algoritmeregister van de Nederlandse overheid](https://algoritmes.overheid.nl) en een indeling naar risico onder de AI-verordening, per functionaliteit van GovChat-NL. Controleer de velden tegen de actuele publicatiestandaard van het Algoritmeregister; de namen kunnen per versie verschillen.

## Indeling onder de AI-verordening

GovChat-NL bevat AI-systemen die met mensen communiceren en tekst maken. Onder de AI-verordening is dat in het standaardgebruik **beperkt risico**: de transparantieverplichtingen van artikel 50 gelden (sinds 2 augustus 2026). Gebruikers moeten weten dat ze met een AI-systeem werken, en tekst die het systeem maakt en die wordt gepubliceerd om het publiek te informeren, moet als zodanig herkenbaar zijn, tenzij een mens die tekst inhoudelijk heeft beoordeeld en er verantwoordelijkheid voor neemt.

Het wordt **hoog risico** zodra een organisatie GovChat-NL inzet voor een toepassing uit bijlage III van de AI-verordening, bijvoorbeeld bij werving of beoordeling van personeel, bij toegang tot overheidsdiensten of uitkeringen, of bij handhaving. Daarvoor is GovChat-NL niet ontworpen en niet beoordeeld. Leg in het eigen AI-beleid vast dat zulk gebruik niet is toegestaan, of doe eerst een volledige toets.

| Functionaliteit | Wat het doet | Risico in standaardgebruik | Wat GovChat-NL voor transparantie doet | Wat de organisatie doet |
| --- | --- | --- | --- | --- |
| Chat (de assistent) | Beantwoordt vragen, zoekt in de documentenbibliotheek en raadsinformatie, maakt grafieken, diagrammen en Office-documenten | Beperkt | Naam van de assistent en een waarschuwing onder de chatinvoer; bronvermelding bij antwoorden uit de kennisbank | Instructie aan medewerkers; controle vóór publicatie |
| Versimpelaar | Herschrijft tekst naar eenvoudiger taal | Beperkt | Vaste melding in de app: "AI kan fouten maken. Controleer betekenis en feiten vóór je deelt." | Medewerker controleert vóór verzending |
| Vertaler | Vertaalt tekst en documenten | Beperkt | Vaste melding in de app dat AI fouten kan maken, met het advies een belangrijke vertaling te laten nalezen | Controle bij officiële stukken |
| Transcriptie | Schrijft vergaderingen uit en maakt notulen, besluiten- en actielijsten | Beperkt | Een label bij de uitwerking dat die door AI is gemaakt (`TRANSCRIPTIE_AI_LABEL`) | Deelnemers informeren dat er wordt opgenomen; notulen laten vaststellen |
| Anonimiseren | Stelt voor welke passages gelakt moeten worden voor openbaarmaking | Beperkt | Elk voorstel moet door een mens worden beoordeeld; verplichte eindcontrole voor de export | De medewerker blijft verantwoordelijk voor het Woo-besluit |
| Beleidskompas | Begeleidt stap voor stap bij het opstellen van beleid | Beperkt | *[controleren: of de app in je installatie herkenbaar is als AI-hulp]* | Inhoudelijke toets door de beleidsmaker |
| Afbeeldingen maken (optioneel) | Maakt afbeeldingen op verzoek | Beperkt, met plicht tot herkenbaarheid bij publicatie | Afbeeldingen komen uit de afbeeldingsfunctie van de assistent | Markeren als AI-gemaakt bij publicatie |

*[invullen: eigen apps of koppelingen die niet in deze tabel staan, en de conclusie van de AI-officer]*

## Voorbeeldtekst voor het Algoritmeregister

| Veld | Voorbeeldtekst |
| --- | --- |
| Naam | GovChat-NL, AI-assistent voor medewerkers |
| Organisatie | *[invullen]* |
| Status | *[invullen: in ontwikkeling, in gebruik]* |
| Publicatiecategorie | Overige algoritmes, tenzij de organisatie het inzet voor een toepassing die impactvol of hoog risico is |
| Korte omschrijving | Medewerkers van *[organisatie]* gebruiken GovChat-NL om informatie te zoeken, teksten op te stellen, samen te vatten, eenvoudiger te maken of te vertalen, vergaderingen uit te werken en documenten te lakken voor openbaarmaking. Het systeem neemt geen besluiten. Een medewerker beoordeelt elke uitkomst. |
| Doel en impact | Medewerkers sneller en beter laten werken, en teksten voor inwoners begrijpelijker maken. Burgers merken het alleen indirect, via teksten die een medewerker heeft gecontroleerd en verstuurd. |
| Afwegingen | *[invullen: waarom een AI-assistent, welke alternatieven]* |
| Menselijke tussenkomst | Elke uitkomst is een voorstel aan de medewerker. Bij Anonimiseren moet de medewerker elk voorstel beoordelen en doet het systeem een eindcontrole voor de export. |
| Risicobeheer | DPIA uitgevoerd op *[invullen]*. Korte bewaartermijnen, aanmelding via de organisatie, apps per groep af te schermen, open broncode. Zie [DPIA](dpia.md) en [BIO2-maatregelen](bio.md). |
| Wettelijke basis | *[invullen]* |
| Impacttoetsen | DPIA: *[invullen]*. IAMA: *[invullen: alleen als de organisatie dat nodig vindt]* |
| Gebruikte gegevens | Wat de medewerker invoert of uploadt, de documentenbibliotheek van de organisatie en openbare bronnen (raadsinformatie via OpenBesluitvorming, nieuws van NOS en L1, feestdagen). |
| Technische werking | Open-sourcesoftware GovChat-NL op basis van LibreChat en n8n. Vragen gaan via LiteLLM naar het taalmodel *[invullen: model en leverancier]*. Antwoorden uit de kennisbank worden opgebouwd uit gevonden passages, met bronvermelding. |
| Leverancier | Software: GovChat-NL (open source, EUPL-1.2). Taalmodel: *[invullen]*. Hosting: *[invullen]*. |
| Broncode | https://github.com/govchat-nl/govchat-nl |
| Contact | *[invullen]* |
