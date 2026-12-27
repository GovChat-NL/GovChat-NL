# GovChat Admin: het beheerpaneel

GovChat Admin is de beheeromgeving van GovChat-NL. Beheerders stellen hier in hoe de assistent zich gedraagt, welke apps en bronnen gebruikers zien en hoe lang gegevens bewaard blijven. Dit document beschrijft de indeling van het paneel en wat ontwikkelaars moeten weten als ze een pagina toevoegen.

## Indeling

Elke pagina heeft dezelfde zijbalk. Op een smal scherm staat de navigatie achter de knop **Menu**. Onderaan de zijbalk staan je naam en rol, **Uitloggen** en de versie van GovChat-NL die de server draait (zie [Versies en releases](releases.md#waar-je-de-versie-ziet)).

## Eerste stap na de installatie: Inrichting

Bovenaan het **Overzicht** staat het blok **Inrichting**. Daarin staat per onderdeel of het al is ingesteld, nog op de GovChat-standaard staat, of bewust standaard is gelaten, met een link naar de pagina waar je het instelt. Loop het na voordat je organisatie live gaat, zodat gebruikers bijvoorbeeld niet de lege contactgegevens van de standaardhandleiding zien.

| Onderdeel | Ingesteld als | Pagina |
|---|---|---|
| Naam van de assistent | een naam in het paneel of in `N8N_ORCHESTRATOR_DISPLAY_NAME` | Assistent en modellen |
| Instructie van de assistent | een eigen masterprompt in het paneel of in de omgevingsvariabele | Assistent en modellen |
| Organisatie en contactgegevens | de gepubliceerde handleiding heeft een organisatienaam en een adres van de servicedesk | Handleiding |
| Privacy en beleid | de gepubliceerde handleiding heeft een privacyadres en een link naar het AI-beleid | Handleiding |
| Rondleiding | eigen teksten en controlevragen opgeslagen | Rondleiding |
| Apps en startscherm | de apps opgeslagen in het paneel, of het startscherm ingesteld met `GOVCHAT_START_*` | Apps |
| Toegang tot apps | een keuze in het paneel of in de omgevingsvariabelen | Toegang tot apps |
| Eigen accounts voor beheerders | aanmelden via de identiteitsprovider ingesteld | Beheerders en rollen |

Het blok leest dezelfde instellingen als die pagina's; er is geen aparte administratie. Laat je een onderdeel bewust op de standaard, klik dan op **Bewust zo laten**. Het blok noemt het dan niet meer als open punt, met wie het zo liet. Met **Toch weer aandacht geven** draai je dat terug. Op een server zonder paneelkeuze kun je dezelfde keuze vooraf vastleggen met `GOVCHAT_ADMIN_SETUP_ACCEPTED`, bijvoorbeeld `rondleiding,toegang`; een keuze op het dashboard gaat voor. Alleen beheerders met volledig beheer kunnen een onderdeel bewust zo laten. Andere rollen zien alleen de onderdelen van hun eigen pagina's.

## Instellingen van de testserver overzetten

Heb je GovChat Admin op een testserver ingericht, dan zet je die instellingen in één stap over naar productie. Je ziet vooraf wat er verandert, er komt eerst een reservekopie, en je kunt het terugdraaien. Zie [instellingen vergelijken en overzetten](instellingen-vergelijken.md#instellingen-overzetten).

## Aanmelden en rollen

Beheerders melden aan met hun eigen account bij de identiteitsprovider van de organisatie, of met het gedeelde wachtwoord (`GOVCHAT_ADMIN_PASSWORD`). Met een eigen account zie je alleen de pagina's van je rol: volledig beheer, teksten en mededelingen, apps en toegang, of alleen lezen. Het gedeelde wachtwoord geeft altijd volledig beheer en is vooral bedoeld voor kleine installaties en als noodtoegang. Hoe je dit instelt staat in [beheerders en rollen](beheerders-en-rollen.md).

| Groep | Pagina | Wat stel je er in |
|---|---|---|
| | Overzicht | Startpagina met het inrichtingsoverzicht, een tegel per onderdeel en snelle instellingen voor de spraaktaal, [gedeelde links](LINK_PREVIEWS.md) en de rondleiding |
| | Dashboard | Een eigen dashboard met blokken over beveiliging, gebruik en kosten, een licht of donker thema, een periodekiezer met tijdlijn, mogelijke aanvallen met uitleg, een wereldbol van verbindingen, voorinstellingen, een standaardindeling voor iedereen en het maandrapport; zie [dashboard](dashboard.md) |
| | Maandrapport | Gebruik, kosten, kwaliteit en beveiliging over één maand, om op te slaan als PDF; zie [dashboard](dashboard.md#maandrapport) |
| | Status | Of de chat, de taalmodellen, de workflows en de documentverwerking bereikbaar zijn, wanneer de laatste back-up is gemaakt en of het [uitwijkmodel](uitwijkmodel.md) is gebruikt; onder *Eigen monitoring* zet je de [metrics](monitoring.md) aan |
| Assistent | Assistent en modellen | Naam in de chat, modelkeuze, masterprompt, limieten voor afbeeldingen en documentbijlagen, [tekstherkenning en beschrijving van afbeeldingen in documentuploads](tekstherkenning.md), het [uitwijkmodel](uitwijkmodel.md) voor als een model niet reageert, hulpmiddelen in de chat (zoals [wetten opzoeken](wetten-opzoeken.md), [lokale regelgeving opzoeken](lokale-regelgeving.md), [overheidsorganisaties](overheidsorganisaties.md), het [Algoritmeregister](algoritmeregister.md) en [RDW-voertuiggegevens](rdw-voertuiggegevens.md)) |
| Assistent | Apps | De apps in het app-menu en het startscherm |
| Voor gebruikers | Handleiding | De handleiding en transparantieverklaring voor gebruikers |
| Voor gebruikers | Rondleiding | Teksten en controlevragen van de rondleiding voor nieuwe gebruikers, teksten en voorbeeldvragen van Wat is er nieuw, teksten van de rondleidingen van het startscherm en de apps, en links naar leeraanbod over AI |
| Voor gebruikers | Mededeling | Een korte mededeling boven de chat en de apps, met begin- en eindtijd |
| Kennis en bronnen | Documenten | De centrale documentenbibliotheek en de bronnen in de chat |
| Kennis en bronnen | Overheidscrawler | Toegestane bronnen, voorgestelde openbare bronnen, interval en handmatige runs |
| Kennis en bronnen | Ingesthistorie | Alleen-lezen overzicht van de nachtelijke verwerking |
| Kennis en bronnen | Vectordatabases | Gevulde Qdrant-collecties delen tussen prod en dev: status, schema, nu uitvoeren en terug naar de vorige versie ([uitleg](vectordatabases-synchroniseren.md)) |
| Kennis en bronnen | Beleidskompas | Stappen, documenten, versies en publicatie |
| Toepassingen | Functionaliteiten | Losse functionaliteiten zoals de Versimpelaar of het Beleidskompas aan- of uitzetten; zie [Functionaliteiten](functionaliteiten.md) |
| Toepassingen | Transcriptie | Bewaartermijn, live opnemen en sjablonen |
| Toepassingen | Vertaler | Talen, standaardkeuzes en bewaartermijn |
| Toepassingen | Anonimiseren | De app aanzetten, welke gegevens worden voorgesteld en de bewaartermijn |
| Toepassingen | Alt-teksten | De app aanzetten, het model, de instructie, de maximale lengte en de bewaartermijn; zie [Alt-teksten](alt-teksten.md) |
| Toepassingen | Office-documenten | Word, PowerPoint en Excel laten maken, met sjablonen en een watermerk zoals *Concept* |
| Inzicht | Gebruik | Per maand actieve gebruikers, gesprekken, gebruik per app en hulpmiddel, geslaagde en mislukte aanroepen van de hulpmiddelen van de assistent, en tokens en geschatte kosten per model, met CSV-export; zie [gebruik en kosten](inzicht-gebruik.md) |
| | Waardering | Duim omhoog en omlaag per week, per model, app en hulpmiddel, met markeringen bij wijzigingen aan de assistent; zie [waardering](inzicht-waardering.md). Hier zet je ook [feedbacksuggesties](feedbacksuggesties.md) in de chat aan |
| | Feedback en ideeën | Berichten die gebruikers insturen (ideeën voor apps en functies, problemen, complimenten) met een status en notitie per bericht en een CSV-export, en de instellingen van het formulier; zie [feedback en ideeën](feedback-en-ideeen.md) |
| Inzicht | Foutmeldingen | Een fout opzoeken met de referentiecode uit een melding, het aantal fouten per soort, de laatste fouten en de bewaartermijn; zie [referentiecodes](referentiecodes.md) |
| Toegang en controle | Toegang tot apps | Welke groepen welke apps mogen gebruiken |
| Toegang en controle | AVG-verzoeken | Alle gegevens van één medewerker exporteren of verwijderen; zie [AVG-verzoeken](avg-verzoeken.md) |
| Toegang en controle | Archief en bewaartermijnen | Bewaartermijnen, gegevens voor de MDTO-metagegevens, de knop *Bewaren voor het archief* en de verantwoording van vernietiging; zie [Archief en bewaartermijnen](archief.md) |
| Toegang en controle | Beheerders en rollen | Wie mag aanmelden en wat elke rol mag wijzigen; zie [beheerders en rollen](beheerders-en-rollen.md) |
| Toegang en controle | Beveiliging | Aanmeldingen, kaart per plaats, controle van de instellingen, gevoelige wijzigingen, actieve sessies en toegestane netwerken; zie [beveiliging](beveiliging.md) |
| Toegang en controle | Signalering | Signalen die aandacht vragen, leeftijd en vervaldatum van sleutels, meldingen per mail of webhook, doorsturen naar de SIEM en de geschiedenis van meldingen; zie [signalering](signalering.md) |
| Toegang en controle | Wijzigingslogboek | Aanmeldingen en wijzigingen in het paneel, zonder inhoud van prompts of teksten |

Voor instellingen geldt overal dezelfde voorrang: wat een beheerder in het paneel opslaat gaat voor de omgevingsvariabele, en die gaat voor de GovChat-standaard. De details per onderdeel staan in het document van dat onderdeel, bijvoorbeeld [modelkeuze](orchestrator-model-choice.md), [masterprompt](orchestrator-prompt-management.md), [transcriptie](transcriptie.md), [vertaler](vertaler.md) en [Office-documenten](office-documenten.md).

Het paneel heeft geen eigen instellingen voor de vormgeving. De omgevingsvariabelen voor aanmelden en rollen (`GOVCHAT_ADMIN_OIDC_*`, `GOVCHAT_ADMIN_GROUPS_*` en `GOVCHAT_ADMIN_PASSWORD_LOGIN`) staan in [beheerders en rollen](beheerders-en-rollen.md); `GOVCHAT_ADMIN_SETUP_ACCEPTED` hoort bij het inrichtingsoverzicht hierboven.

## Voor ontwikkelaars: een pagina toevoegen of aanpassen

De pagina's staan in `services/admin-overlay/admin/views/`. Ze delen één stijlbestand en één navigatie:

- **Stijl.** `views/admin-assets/admin.css` bevat de kleuren, knoppen, formuliervelden, kaarten, tabellen en meldingen. Laad het op elke pagina met `<link rel="stylesheet" href="admin-assets/admin.css">` en gebruik de bestaande klassen (`card`, `btn btn-primary`, `btn-secondary`, `btn-danger`, `row`, `group`, `muted`, `badge`, `notice`, `actions`). Zet alleen stijl in de pagina zelf als die echt bij die ene pagina hoort.
- **Toegankelijkheid.** Koppel elk label met `for` aan het `id` van zijn veld. Voor formulieren die een editor in JavaScript opbouwt als `<label>Naam</label><input>`, koppelt `admin-assets/form-labels.js` (door de schil op elke pagina gezet) het label alsnog aan het veld erna. Zet een brede tabel in `<div class="table-wrap" tabindex="0" role="region" aria-label="…">`. Een nieuwe pagina in de zijbalk wordt vanzelf getoetst; zie [Toegankelijkheid](toegankelijkheid.md).
- **Navigatie.** Zet `<body class="admin">` en direct daarna de markering `<!--admin-nav-->`. De server vervangt die door de zijbalk en markeert de huidige pagina. De indeling staat op één plek: `NAV_GROUPS` in `lib/admin-shell.js`. Voeg een nieuwe pagina daar toe, en ook als tegel op het overzicht.
- **Instellingen documenteren.** Beschrijf elke nieuwe pagina in [`beheerpaneel-instellingen.json`](beheerpaneel-instellingen.json): wat je er instelt, de omgevingsvariabelen die de standaard leveren, het bestand waarin het paneel opslaat en hoe je teruggaat naar `.env`. Heeft een instelling geen omgevingsvariabele, zet dan de reden erbij. `scripts/check-instellingen.py` (in `make lint` en de kwaliteitschecks) faalt als een pagina of variabele ontbreekt. De website bouwt hieruit de beheerdocumentatie.
- **Rollen.** Een nieuwe pagina en elke nieuwe wijzigende route vallen onder volledig beheer. Hoort de pagina bij een beperktere rol, deel hem dan in in `PAGE_AREAS` en `WRITE_AREAS` in `lib/admin-accounts.js`. Menu en tegels op het overzicht volgen vanzelf.
- **Inhoud.** Zet de inhoud in `<main class="container" id="inhoud">` en begin met `<header class="page-head">` met een `h1` en één zin uitleg.
- **Relatieve links.** Gebruik alleen relatieve adressen (`href="dashboard"`, `fetch("api/…")`). Het paneel draait vaak achter een proxy met een padvoorvoegsel.
- **Geen externe bronnen.** Het stijlbestand laadt geen lettertypen, afbeeldingen of scripts van buiten. Sommige pagina's hebben een strikte Content-Security-Policy; de navigatie werkt daarom zonder script.

De tests in `tests/manual/admin-shell.test.js` controleren dat elke pagina het gedeelde stijlbestand en precies één navigatiemarkering heeft, en dat elke pagina in de navigatie staat.
