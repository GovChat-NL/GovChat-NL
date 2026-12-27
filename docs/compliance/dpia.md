# DPIA-sjabloon voor GovChat-NL

Dit sjabloon volgt de indeling van het Model DPIA Rijksdienst (deel A tot en met D). Wat GovChat-NL zelf bepaalt, is ingevuld. Wat per organisatie verschilt, staat als *[invullen: …]*. Controleer de ingevulde waarden tegen je eigen installatie: een beheerder kan bewaartermijnen, modellen en apps anders instellen. Zie de [uitleg bij dit pakket](README.md).

## Deel A. Beschrijving

### 1. Voorstel

GovChat-NL is een AI-assistent voor medewerkers van *[invullen: organisatie]*. Medewerkers stellen vragen in een chat, laten teksten samenvatten, vereenvoudigen of vertalen, laten vergaderingen uitschrijven en laten documenten lakken voor openbaarmaking. Het systeem draait op *[invullen: eigen server of hostingpartij, locatie]* en gebruikt taalmodellen van *[invullen: leverancier en regio, bijvoorbeeld Azure OpenAI in de EU]*.

GovChat-NL neemt geen besluiten over burgers of medewerkers. De medewerker beoordeelt elk antwoord zelf en blijft verantwoordelijk voor wat er met de uitkomst gebeurt.

*[invullen: aanleiding, welke afdelingen het gebruiken, aantal gebruikers, startdatum]*

### 2. Persoonsgegevens

| Categorie | Van wie | Voorbeelden | Waar |
| --- | --- | --- | --- |
| Accountgegevens | Medewerkers | Naam, e-mailadres, gebruikers-id, groepen uit de identiteitsprovider, rol | MongoDB (`mongodb`) |
| Inhoud van gesprekken | Medewerkers, en iedereen over wie een medewerker schrijft | Vragen, antwoorden, titels van gesprekken | MongoDB, zoekindex (`meilisearch`) |
| Bestanden | Medewerkers, en personen in die bestanden | Geüploade documenten, gemaakte afbeeldingen en Office-bestanden | Bestandsopslag van LibreChat, GovChat Admin (`govchat-overlay-admin`), vectoropslag (`pgvector`, alleen met het profiel `rag`) |
| App-gegevens | Medewerkers, en personen in de teksten | Teksten in de Versimpelaar en de Vertaler, documenten in Anonimiseren, afbeeldingen en documenten in Alt-teksten | GovChat Admin |
| Opnames en transcripten | Deelnemers aan een vergadering | Stemopnames (tijdelijk), transcripten, notulen en actielijsten, namen van deelnemers | GovChat Admin |
| Gebruiksgegevens | Medewerkers | Sessies, verbruik per model, toolaanroepen, rondleidingvoortgang, waarderingen van antwoorden met toelichting (ook als de gebruiker een [voorgestelde feedback](../feedbacksuggesties.md) verzendt), berichten via [Feedback en ideeën](../feedback-en-ideeen.md) met naam en e-mailadres als de gebruiker contact toestaat | MongoDB, Redis (`redis`), LiteLLM-database (`litellm-postgres`), GovChat Admin |
| Technische logboeken | Medewerkers en beheerders | IP-adres van beheerders, sessiecodes, foutmeldingen, mislukte workflow-uitvoeringen | Wijzigingslogboek en foutregister ([referentiecodes](../referentiecodes.md)) van GovChat Admin, n8n (`n8n-postgres`), containerlogboeken |

Bijzondere en strafrechtelijke persoonsgegevens worden niet bewust verwerkt, maar kunnen in vrije tekst, documenten en opnames voorkomen. Zie vraag 11.

### 3. Verwerkingen

| Verwerking | Onderdelen |
| --- | --- |
| Aanmelden | LibreChat (`librechat`) met de identiteitsprovider van de organisatie (bijvoorbeeld Entra ID) |
| Chatten met de assistent | `librechat`, `librechat-proxy`, `n8n-openai-bridge`, `n8n`, `n8n-runners`, `litellm` en het taalmodel |
| Tekst uit bijlagen halen | `tika`, `upload-tika` en `document-extractor` (uitleesdienst voor uploads); optioneel een OCR-model via `litellm` voor gescande pagina's en een visionmodel voor afbeeldingen in PDF's ([tekstherkenning](../tekstherkenning.md)) |
| Zoeken in de documentenbibliotheek en raadsinformatie | `qdrant`, `openbesluitvorming-statistics`, `openbesluitvorming-ingest` (alleen openbare raadsinformatie) |
| Zoeken in eigen documenten (optioneel) | `pgvector`, `rag-api` |
| Wetsartikelen vinden in de wettenindex (optioneel) | `wetten-index` (alleen openbare wetstekst van KOOP), `qdrant`, `litellm` |
| Gevulde vectorcollecties delen tussen omgevingen (optioneel) | `vector-sync` (alleen collecties die de beheerder noemt, bedoeld voor openbare brondata; via een private GitHub-repository; geen gebruikersbestanden), `qdrant` |
| Apps: Versimpelaar, Vertaler, Transcriptie, Anonimiseren, Alt-teksten, Office-documenten | `govchat-overlay-admin`, `anonimiseren` (detectieservice, optioneel), `litellm` |
| Opruimen volgens bewaartermijn en AVG-verzoeken | `govchat-retention`, `n8n-log-pruner` |
| Beheer | `govchat-overlay-admin` (GovChat Admin), `admin-panel` (beheer van LibreChat), `pgadmin` (optioneel) |
| Installatie en hulpprogramma's zonder eigen gegevens | `librechat-permissions`, `n8n-bootstrap`, `librechat-seed-admin` (alleen test), `openbesluitvorming-test-restore` (alleen test) |

Gegevens buiten GovChat-NL: de vraag en de context gaan naar het taalmodel via LiteLLM. Hulpmiddelen halen openbare informatie op (nieuws van NOS en L1, feestdagen, raadsinformatie van OpenBesluitvorming) zonder persoonsgegevens mee te sturen. Een koppeling met TOPdesk leest alleen kennisitems. Staat tekstherkenning via een OCR-model aan (standaard uit), dan gaat een geüploade PDF met gescande pagina's via LiteLLM naar dat model. Pagina's met een grafiek, schema of foto in een geüploade PDF gaan als afbeelding via LiteLLM naar een visionmodel (standaard aan, met het visionmodel van de assistent; uit te zetten). *[invullen: welke koppelingen staan aan, en of tekstherkenning via een OCR-model of het beschrijven van afbeeldingen aanstaat, bij welke aanbieder en in welke regio]*

### 4. Verwerkingsdoeleinden

Medewerkers ondersteunen bij hun werk: informatie zoeken, teksten opstellen, samenvatten, vereenvoudigen en vertalen, vergaderingen uitwerken en documenten lakken voor openbaarmaking. Daarnaast: het systeem beveiligen, beheren en verantwoorden (logboeken), en verzoeken van betrokkenen afhandelen.

*[invullen: eventuele extra doelen. Gebruik voor beoordeling van medewerkers is niet voorzien en vraagt een nieuwe DPIA.]*

### 5. Betrokken partijen

| Partij | Rol | Toelichting |
| --- | --- | --- |
| *[invullen: organisatie]* | Verwerkingsverantwoordelijke | |
| *[invullen: hostingpartij]* | Verwerker | Alleen als de server niet zelf wordt beheerd |
| *[invullen: leverancier taalmodel]* | Verwerker | Ontvangt vragen, context en (bij Transcriptie) audio. Leg in de verwerkersovereenkomst vast dat gegevens niet voor training worden gebruikt en hoe lang ze worden bewaard |
| GovChat-NL (open source) | Geen | Levert alleen software; heeft geen toegang tot gegevens |

### 6. Belangen bij de verwerking

*[invullen: belang van de organisatie (efficiëntie, toegankelijke teksten, sneller openbaar maken) en belang van medewerkers en derden (vertrouwelijkheid, geen beoordeling op basis van chatgebruik)]*

### 7. Verwerkingslocaties

| Onderdeel | Locatie |
| --- | --- |
| GovChat-NL en alle opslag | *[invullen: datacenter en land]* |
| Taalmodel | *[invullen: regio, bijvoorbeeld EU Data Boundary]* |
| Identiteitsprovider | *[invullen]* |
| Back-ups | *[invullen]* |

### 8. Juridisch en beleidsmatig kader

AVG, Uitvoeringswet AVG, AI-verordening (zie [Algoritmeregister en AI-verordening](algoritmeregister.md)), Archiefwet (zie [GovChat-NL en de Archiefwet](archiefwet.md)), Wet open overheid (bij Anonimiseren), BIO2 (zie [BIO2-maatregelen](bio.md)). *[invullen: eigen beleid, zoals AI-beleid en informatiebeveiligingsbeleid]*

### 9. Bewaartermijnen

Standaardwaarden van GovChat-NL. Een beheerder kan ze aanpassen in `.env` of in GovChat Admin. Zie het [bewaarbeleid](../retention-policy.md).

| Gegevens | Standaard | Instelling |
| --- | --- | --- |
| Gesprekken en berichten | 720 uur (30 dagen) na het laatste bericht | `GOVCHAT_CHAT_RETENTION_HOURS` |
| Geüploade bestanden | 30 dagen | `GOVCHAT_UPLOAD_RETENTION_DAYS` |
| Prompts in de promptbibliotheek | 730 dagen na de laatste wijziging | `GOVCHAT_PROMPT_RETENTION_DAYS` |
| Gemaakte afbeeldingen | 30 dagen | `GOVCHAT_GENERATED_IMAGE_RETENTION_DAYS` |
| Status van afbeeldingstaken | 24 uur | `IMAGE_JOBS_TTL_HOURS` |
| Office-bestanden die de assistent maakte | 24 uur | `GOVCHAT_OFFICE_FILE_TTL_HOURS` |
| Datasets: tabellen met cijfers die de assistent tijdelijk bewaarde | 24 uur (1 tot 168) | `GOVCHAT_DATASETS_TTL_HOURS` |
| Versimpelaar | 30 dagen | `VERSIMPELAAR_RETENTION_DAYS` |
| Vertaler | 30 dagen | `VERTALER_RETENTION_DAYS` |
| Anonimiseren | 14 dagen | `ANONIMISEREN_RETENTION_DAYS` |
| Alt-teksten | 7 dagen | `ALT_TEKSTEN_RETENTION_DAYS` |
| Transcriptie | 30 dagen, de medewerker kiest zelf tot het maximum van 365 dagen. Audio wordt na het uitschrijven verwijderd | `TRANSCRIPTIE_RETENTION_DAYS`, `TRANSCRIPTIE_RETENTION_DAYS_MAX` |
| Mislukte workflow-uitvoeringen in n8n | 718 uur | `N8N_EXECUTION_RETENTION_HOURS` |
| Logbestanden van n8n | 30 dagen | `N8N_LOG_RETENTION_DAYS` |
| Foutregister met referentiecodes in GovChat Admin (tijdstip, onderdeel, route en status; geen gebruikersgegevens) | 14 dagen | `GOVCHAT_ERROR_REFERENCE_RETENTION_DAYS` |
| Beveiligingskaart in GovChat Admin (alleen aantallen per dag per plaats of land; geen IP-adressen) | 90 dagen | `GOVCHAT_SECURITY_MAP_RETENTION_DAYS` |
| Berichten via [Feedback en ideeën](../feedback-en-ideeen.md) in GovChat Admin (naam en e-mailadres alleen als de gebruiker contact toestaat) | 365 dagen | `GOVCHAT_FEEDBACK_FORM_RETENTION_DAYS` |
| Wijzigingslogboek van GovChat Admin | Tot 2 MB, daarna de nieuwste helft | Vast |
| Verantwoording van vernietiging (per opruimronde aantallen, termijn en grensdatum; geen inhoud of gebruikers) | Tot de beheerder haar verwijdert; zie [Archiefwet](archiefwet.md) | Vast |
| Verbruiksregistratie in LiteLLM | Geen automatische opruiming | *[invullen: eigen termijn]* |
| Back-ups | Buiten GovChat-NL | *[invullen]* |

De opruimtaak draait elke `GOVCHAT_RETENTION_SWEEP_INTERVAL_MINUTES` minuten (standaard 60).

## Deel B. Rechtmatigheid

### 10. Rechtsgrond

*[invullen: meestal artikel 6 lid 1 sub e AVG (taak van algemeen belang) voor de inhoudelijke taak waarvoor de medewerker GovChat gebruikt, en sub f of e voor beveiliging en logboeken. Leg vast welke taak.]*

### 11. Bijzondere persoonsgegevens

GovChat-NL is niet bedoeld voor bijzondere of strafrechtelijke persoonsgegevens, maar kan ze niet tegenhouden in vrije tekst, documenten en opnames. *[invullen: instructie aan medewerkers, bijvoorbeeld in de [handleiding](../configurable-manual.md) en de [waarschuwing onder de chatinvoer](../chat-disclaimer.md); welke afdelingen uitgezonderd zijn]*

### 12. Doelbinding

Gegevens worden alleen gebruikt om de medewerker te antwoorden en voor beheer. Gesprekken zijn standaard alleen zichtbaar voor de medewerker zelf. Delen gebeurt alleen op initiatief van de medewerker (gedeelde link, gedeelde transcriptie). Beheerders zien geen inhoud van gesprekken in GovChat Admin; bij een [AVG-verzoek](../avg-verzoeken.md) kan een beheerder wel een export maken.

### 13. Noodzaak en evenredigheid

*[invullen: waarom een AI-assistent nodig is, welke alternatieven zijn overwogen, en waarom de bewaartermijnen passend zijn]*

Maatregelen die GovChat-NL zelf meebrengt: korte standaardbewaartermijnen, één vaste koppeling naar de taalmodellen (geen losse diensten per app), apps per groep af te schermen ([toegang tot apps](../toegang-tot-apps.md)), transparantie in de chat (naam en waarschuwing van de assistent) en open broncode.

### 14. Rechten van betrokkenen

| Recht | Hoe |
| --- | --- |
| Informatie | *[invullen: privacyverklaring voor medewerkers]*; de handleiding in GovChat legt uit wat er met gegevens gebeurt |
| Inzage en overdraagbaarheid | Export per medewerker in GovChat Admin, zie [AVG-verzoeken](../avg-verzoeken.md) |
| Verwijdering | Medewerkers verwijderen zelf gesprekken en app-geschiedenis; een beheerder verwijdert alles van één medewerker via [AVG-verzoeken](../avg-verzoeken.md) |
| Rectificatie | Accountgegevens komen uit de identiteitsprovider; *[invullen]* |
| Derden in teksten en opnames | *[invullen: hoe een verzoek van iemand die geen medewerker is wordt behandeld]* |

## Deel C. Risico's

| Risico | Kans en impact | Toelichting |
| --- | --- | --- |
| Onjuist antwoord wordt overgenomen | *[invullen]* | Taalmodellen kunnen overtuigend fout zijn |
| Vertrouwelijke gegevens bij de modelleverancier | *[invullen]* | Afhankelijk van de verwerkersovereenkomst en de regio |
| Onbevoegde toegang tot gesprekken | *[invullen]* | Account- of serverinbraak |
| Te lang bewaren | *[invullen]* | Back-ups, LiteLLM-registratie en logboeken vallen buiten de opruimtaak |
| Bijzondere persoonsgegevens in opnames en documenten | *[invullen]* | Transcriptie en Anonimiseren verwerken volledige documenten en vergaderingen; Alt-teksten stuurt afbeeldingen (soms met herkenbare personen) naar het model |
| Ongewenste beoordeling van medewerkers op basis van gebruik | *[invullen]* | Verbruiksgegevens per gebruiker bestaan |

## Deel D. Maatregelen

| Risico | Maatregel van GovChat-NL | Maatregel van de organisatie |
| --- | --- | --- |
| Onjuist antwoord | Bronvermelding in antwoorden uit de kennisbank; waarschuwing onder de chatinvoer; de medewerker beslist | *[invullen: instructie en training]* |
| Gegevens bij leverancier | Alle modelverkeer via één koppeling (LiteLLM) met instelbare modellen | *[invullen: verwerkersovereenkomst, EU-regio, geen training]* |
| Onbevoegde toegang | Aanmelding via SSO, apps per groep, beheerpaneel alleen op `127.0.0.1`, beheerders met eigen account en rol, wijzigingslogboek met de naam van de beheerder | *[invullen: MFA, netwerkafscherming, groepen per beheerdersrol]* |
| Te lang bewaren | Automatische opruiming en AVG-verzoeken | *[invullen: bewaartermijn back-ups en LiteLLM]* |
| Bijzondere gegevens | Korte bewaartermijnen, audio direct na uitschrijven weg | *[invullen: instructie, eventueel apps afschermen]* |
| Beoordeling medewerkers | Geen rapportage per medewerker in GovChat Admin | *[invullen: afspraak met de OR]* |

*[invullen: conclusie, restrisico, besluit, datum, handtekening FG en verantwoordelijke]*
