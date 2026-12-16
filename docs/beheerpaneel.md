# GovChat Admin: het beheerpaneel

GovChat Admin is de beheeromgeving van GovChat-NL. Beheerders stellen hier in hoe de assistent zich gedraagt, welke apps en bronnen gebruikers zien en hoe lang gegevens bewaard blijven. Dit document beschrijft de indeling van het paneel en wat ontwikkelaars moeten weten als ze een pagina toevoegen.

## Indeling

Elke pagina heeft dezelfde zijbalk. Op een smal scherm staat de navigatie achter de knop **Menu**. Onderaan de zijbalk, onder **Uitloggen**, staat de versie van GovChat-NL die de server draait (zie [Versies en releases](releases.md#waar-je-de-versie-ziet)).

| Groep | Pagina | Wat stel je er in |
|---|---|---|
| | Overzicht | Startpagina met een tegel per onderdeel en snelle instellingen voor de spraaktaal en de rondleiding |
| | Status | Of de chat, de taalmodellen, de workflows en de documentverwerking bereikbaar zijn, en wanneer de laatste back-up is gemaakt |
| Assistent | Assistent en modellen | Naam in de chat, modelkeuze, masterprompt, limieten voor afbeeldingen en documentbijlagen, hulpmiddelen in de chat |
| Assistent | Apps | De apps in het app-menu en het startscherm |
| Voor gebruikers | Handleiding | De handleiding en transparantieverklaring voor gebruikers |
| Voor gebruikers | Rondleiding | Teksten en controlevragen van de rondleiding voor nieuwe gebruikers, en links naar leeraanbod over AI |
| Voor gebruikers | Mededeling | Een korte mededeling boven de chat en de apps, met begin- en eindtijd |
| Kennis en bronnen | Documenten | De centrale documentenbibliotheek en de bronnen in de chat |
| Kennis en bronnen | Overheidscrawler | Toegestane bronnen, interval en handmatige runs |
| Kennis en bronnen | Ingesthistorie | Alleen-lezen overzicht van de nachtelijke verwerking |
| Kennis en bronnen | Beleidskompas | Stappen, documenten, versies en publicatie |
| Toepassingen | Transcriptie | Bewaartermijn, live opnemen en sjablonen |
| Toepassingen | Vertaler | Talen, standaardkeuzes en bewaartermijn |
| Toepassingen | Anonimiseren | De app aanzetten, welke gegevens worden voorgesteld en de bewaartermijn |
| Toepassingen | Office-documenten | Word, PowerPoint en Excel laten maken, met sjablonen en een watermerk zoals *Concept* |
| Toegang en controle | Toegang tot apps | Welke groepen welke apps mogen gebruiken |
| Toegang en controle | Wijzigingslogboek | Aanmeldingen en wijzigingen in het paneel, zonder inhoud van prompts of teksten |

Voor instellingen geldt overal dezelfde voorrang: wat een beheerder in het paneel opslaat gaat voor de omgevingsvariabele, en die gaat voor de GovChat-standaard. De details per onderdeel staan in het document van dat onderdeel, bijvoorbeeld [modelkeuze](orchestrator-model-choice.md), [masterprompt](orchestrator-prompt-management.md), [transcriptie](transcriptie.md), [vertaler](vertaler.md) en [Office-documenten](office-documenten.md).

Het paneel heeft geen eigen instellingen voor de vormgeving. Er zijn dus geen omgevingsvariabelen bijgekomen.

## Voor ontwikkelaars: een pagina toevoegen of aanpassen

De pagina's staan in `services/admin-overlay/admin/views/`. Ze delen één stijlbestand en één navigatie:

- **Stijl.** `views/admin-assets/admin.css` bevat de kleuren, knoppen, formuliervelden, kaarten, tabellen en meldingen. Laad het op elke pagina met `<link rel="stylesheet" href="admin-assets/admin.css">` en gebruik de bestaande klassen (`card`, `btn btn-primary`, `btn-secondary`, `btn-danger`, `row`, `group`, `muted`, `badge`, `notice`, `actions`). Zet alleen stijl in de pagina zelf als die echt bij die ene pagina hoort.
- **Navigatie.** Zet `<body class="admin">` en direct daarna de markering `<!--admin-nav-->`. De server vervangt die door de zijbalk en markeert de huidige pagina. De indeling staat op één plek: `NAV_GROUPS` in `lib/admin-shell.js`. Voeg een nieuwe pagina daar toe, en ook als tegel op het overzicht.
- **Instellingen documenteren.** Beschrijf elke nieuwe pagina in [`beheerpaneel-instellingen.json`](beheerpaneel-instellingen.json): wat je er instelt, de omgevingsvariabelen die de standaard leveren, het bestand waarin het paneel opslaat en hoe je teruggaat naar `.env`. Heeft een instelling geen omgevingsvariabele, zet dan de reden erbij. `scripts/check-instellingen.py` (in `make lint` en de kwaliteitschecks) faalt als een pagina of variabele ontbreekt. De website bouwt hieruit de beheerdocumentatie.
- **Inhoud.** Zet de inhoud in `<main class="container" id="inhoud">` en begin met `<header class="page-head">` met een `h1` en één zin uitleg.
- **Relatieve links.** Gebruik alleen relatieve adressen (`href="dashboard"`, `fetch("api/…")`). Het paneel draait vaak achter een proxy met een padvoorvoegsel.
- **Geen externe bronnen.** Het stijlbestand laadt geen lettertypen, afbeeldingen of scripts van buiten. Sommige pagina's hebben een strikte Content-Security-Policy; de navigatie werkt daarom zonder script.

De tests in `tests/manual/admin-shell.test.js` controleren dat elke pagina het gedeelde stijlbestand en precies één navigatiemarkering heeft, en dat elke pagina in de navigatie staat.
