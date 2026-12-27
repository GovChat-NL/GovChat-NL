<p align="center">
  <a href="https://govchat-nl.github.io/">
    <img src="https://govchat-nl.github.io/img/banner.png" alt="GovChat-NL — AI voor de Nederlandse overheid" width="100%" />
  </a>
</p>

## Wat is GovChat-NL?

GovChat-NL is een open-source AI-platform voor en door Nederlandse overheidsorganisaties. Medewerkers chatten met een assistent die documenten en openbare bronnen kan raadplegen, en ze gebruiken aparte apps voor één taak, zoals een brief vereenvoudigen, een document vertalen, een vergadering notuleren of een document lakken voor de Woo. De organisatie draait het in haar eigen omgeving en kiest zelf welke taalmodellen ze aansluit.

🌐 **Website:** [govchat-nl.github.io](https://govchat-nl.github.io/) · 👀 **[Zo ziet het eruit](https://govchat-nl.github.io/docs/functies/zo-ziet-het-eruit)** · 🧰 **[Alle tools en apps](https://govchat-nl.github.io/docs/functies/alle-tools-en-apps)** · 🗺️ **[Roadmap](https://govchat-nl.github.io/docs/visie/roadmap)** · 🧪 **[Probeer het](#eerst-even-proberen)** · 🚀 **[Snel starten](#snel-starten)** · 📚 **[Alle documentatie](docs/README.md)**

<p>
  <img alt="Het startscherm met begroeting, vraagveld, apps en Wat is er nieuw" src="https://govchat-nl.github.io/img/home/startscherm.png" width="62%" />
  <img alt="Een gesprek in de chat waarin de assistent een hulpmiddel gebruikt" src="https://govchat-nl.github.io/img/home/chat.png" width="36%" />
</p>

*Alle schermafbeeldingen in dit document tonen verzonnen voorbeeldgegevens. Ze komen van de [website](https://govchat-nl.github.io/), die bij elke nieuwe functie wordt bijgewerkt.*

## In beeld

| | |
| --- | --- |
| <img alt="Een staafdiagram met kerncijfers in de chat" src="https://govchat-nl.github.io/img/functies/grafiek-kerncijfers.png" /> **Cijfers in beeld.** De assistent tekent een grafiek met tabel en download. | <img alt="Een Word-document in de huisstijl, gemaakt in de chat" src="https://govchat-nl.github.io/img/functies/office-word.png" /> **Documenten in de huisstijl.** Word, PowerPoint en Excel in het sjabloon van de organisatie. |
| <img alt="De Versimpelaar met bron en resultaat naast elkaar" src="https://govchat-nl.github.io/img/functies/versimpelaar.png" /> **Versimpelaar.** Een tekst herschrijven naar taalniveau B1 of B2. | <img alt="De Vertaler met aandachtspunten bij de vertaling" src="https://govchat-nl.github.io/img/functies/vertaler.png" /> **Vertaler.** Vertalen met controle op getallen en beschermde woorden. |
| <img alt="Notulen en een actielijst uit een opname" src="https://govchat-nl.github.io/img/functies/transcriptie-notulen.png" /> **Transcriptie.** Een vergadering opnemen en er notulen of een actielijst van maken. | <img alt="Voorstellen om te lakken beoordelen in Anonimiseren" src="https://govchat-nl.github.io/img/functies/anonimiseren-beoordelen.png" /> **Anonimiseren.** Voorstellen om te lakken beoordelen, met een gelakte PDF en inventarislijst. |
| <img alt="Het Beleidskompas met de vier stappen" src="https://govchat-nl.github.io/img/home/beleidskompas-kaart.png" /> **Beleidskompas.** Stap voor stap een beleidsafweging maken. | <img alt="De ingebouwde handleiding" src="https://govchat-nl.github.io/img/functies/handleiding.png" /> **Handleiding en rondleiding.** Uitleg over verantwoord werken met AI, in de eigen woorden van de organisatie. |
| <img alt="Wat is er nieuw, geopend vanaf het startscherm" src="https://govchat-nl.github.io/img/functies/startscherm-wat-is-er-nieuw.png" /> **Wat is er nieuw.** Na een update de nieuwe functies zien, met voorbeeldvragen. | <img alt="Het overzicht van het beheerpaneel GovChat Admin" src="https://govchat-nl.github.io/img/beheer/dashboard.png" /> **Eén beheerpaneel.** De assistent, de apps, de teksten en de toegang instellen zonder code. |

Meer schermen staan op [zo ziet het eruit](https://govchat-nl.github.io/docs/functies/zo-ziet-het-eruit), en het beheerpaneel scherm voor scherm op [het beheerpaneel](https://govchat-nl.github.io/docs/beheer/beheerpaneel).

## Waarom GovChat-NL?

- **Gemaakt voor overheidswerk.** Naast de chat zijn er apps voor taken die bij elke overheid terugkomen, en koppelingen met bronnen zoals raads- en Statenstukken.
- **In eigen beheer.** Het platform draait op een eigen server of in de eigen cloudomgeving. Gesprekken, documenten en instellingen blijven daar.
- **Vrije keuze van taalmodel.** Via LiteLLM sluit je de modellen aan van de aanbieder die de organisatie kiest, en je kunt later wisselen zonder de rest aan te passen.
- **Hulp bij AI-geletterdheid.** Een ingebouwde handleiding legt medewerkers uit hoe ze verantwoord met AI werken. De organisatie past de tekst aan haar eigen afspraken aan.
- **Instelbaar zonder code.** Bijna alles is in te stellen in het beheerpaneel **GovChat Admin**: de naam en de instructie van de assistent, de hulpmiddelen, de apps, de huisstijl en de bewaartermijnen.
- **Centrale basis, lokale vrijheid.** Overheden onderhouden samen één basis. Elke organisatie stelt die in via configuratie, zonder de broncode te wijzigen.
- **Aanmelden met het eigen account.** Medewerkers melden aan met het account van de organisatie, via Microsoft Entra ID (SSO).
- **Open source.** De code staat hier, onder een open licentie. Er is geen leverancier en geen licentieprijs per gebruiker.

> **Status.** GovChat-NL is een referentie-implementatie. Je richt zelf de beveiliging, de back-ups, de toegang en de afspraken met de modelaanbieder in voordat je het in productie neemt. Zie [Voordat je in productie gaat](#voordat-je-in-productie-gaat).

Moet je beoordelen of GovChat-NL iets is voor jouw organisatie? Begin bij [voor wie beslist](https://govchat-nl.github.io/docs/functies/voor-beslissers): wat je nodig hebt, waar de kosten zitten en waar gegevens heen gaan.

## Wat kan het?

### De assistent in de chat

Gebruikers praten met één assistent. Die kiest zelf welk hulpmiddel hij nodig heeft, en de gebruiker ziet in de chat welk hulpmiddel er draait.

| Functie | Wat de gebruiker ermee doet | Meer informatie |
| --- | --- | --- |
| Modelkeuze | Kiezen tussen Luna, Terra en Sol: snel, gebalanceerd of krachtig. Met Auto kiest GovChat per vraag het passende model | [modelkeuze](docs/orchestrator-model-choice.md) |
| Uitwijkmodel | Reageert een model niet of zit het aan zijn limiet, dan gebruikt LiteLLM een vooraf gekozen ander model, zodat de chat en de apps blijven werken (standaard uit, instelbaar via `LITELLM_FALLBACKS` en GovChat Admin) | [uitwijkmodel](docs/uitwijkmodel.md) |
| Grafieken en kerncijfers | Cijfers laten tekenen, met tabel en download | [grafieken in de chat](docs/grafieken-in-de-chat.md) |
| Procesdiagrammen | Een beschreven proces of beslisboom laten tekenen | [procesdiagrammen in de chat](docs/procesdiagrammen-in-de-chat.md) |
| Wetten en regelingen | De geldende tekst van een wetsartikel opzoeken, met link naar wetten.overheid.nl. Met de optionele wettenindex ook als je niet weet in welke wet het staat | [wetten opzoeken](docs/wetten-opzoeken.md), [wettenindex](docs/wettenindex.md) |
| Lokale regelgeving | De geldende tekst van een verordening, beleidsregel of mandaatbesluit van een gemeente, provincie of waterschap opzoeken, met link naar lokaleregelgeving.overheid.nl. Staat standaard uit; aan of uit via `N8N_ORCHESTRATOR_ENABLE_LOKALE_REGELGEVING` en GovChat Admin → Assistent en modellen (het paneel wint), met de eigen organisatie in `N8N_LOKALE_REGELGEVING_OWN_ORGANISATIONS` | [lokale regelgeving opzoeken](docs/lokale-regelgeving.md) |
| Adressen en gebieden | Een adres, postcode, gemeente, wijk, buurt of perceel opzoeken bij PDOK, de openbare locatiedienst van het Kadaster. Staat standaard uit | [adressen en gebieden opzoeken bij PDOK](docs/pdok-locaties.md) |
| Omgevingsdocumenten | Opzoeken welke omgevingsvisie, omgevingsverordening of welk omgevingsplan een overheid heeft, en welke documenten op een adres gelden, via het Omgevingsloket (DSO). Staat standaard uit en vraagt een gratis API-sleutel van het DSO in `OMGEVINGSLOKET_API_KEY`; aan of uit via `N8N_ORCHESTRATOR_ENABLE_OMGEVINGSLOKET` en GovChat Admin → Orchestrator (het paneel wint) | [Omgevingsloket in de chat](docs/omgevingsloket.md) |
| Overheidsorganisaties | Opzoeken hoe je een overheidsorganisatie bereikt, of welke gemeenten of waterschappen in een provincie liggen, uit het Register van Overheidsorganisaties. Staat standaard uit | [overheidsorganisaties opzoeken](docs/overheidsorganisaties.md) |
| Algoritmeregister | Zoeken welke algoritmes andere overheden hebben geregistreerd en hoe ze die beschrijven. Staat standaard uit | [zoeken in het Algoritmeregister](docs/algoritmeregister.md) |
| Voertuiggegevens | Bij een kenteken de openbare gegevens van de RDW opzoeken, zoals voertuigsoort, brandstof en emissieklasse. Staat standaard uit | [voertuiggegevens opzoeken bij de RDW](docs/rdw-voertuiggegevens.md) |
| CBS-cijfers | Officiële cijfers opzoeken in CBS StatLine, met tabelnummer als bron, en ze doorgeven aan een grafiek of Excel-bestand. Staat standaard uit | [CBS StatLine in de chat](docs/cbs-statline.md) |
| Uitspraken | Uitspraken van de Raad van State en andere hoogste rechters opzoeken in de open data van de Rechtspraak, met ECLI en link. Staat standaard uit; aan of uit via `N8N_ORCHESTRATOR_ENABLE_RECHTSPRAAK` en GovChat Admin (het paneel wint) | [uitspraken opzoeken](docs/rechtspraak.md) |
| Bedrijfsgegevens | Rechtsvorm, activiteiten en status van een onderneming op KVK-nummer uit de gratis open dataset van de KVK; zoeken op naam met een eigen KVK-sleutel in `KVK_API_KEY`. Staat standaard uit | [KVK Handelsregister](docs/kvk-handelsregister.md) |
| Bestemmingsplannen | Welk bestemmingsplan en welke bestemming op een adres gelden, via de Ruimtelijke Plannen API van het DSO. Staat standaard uit en vraagt een gratis sleutel in `RUIMTELIJKE_PLANNEN_API_KEY` | [bestemmingsplannen opzoeken](docs/ruimtelijke-plannen.md) |
| Weer en klimaat | Gemeten neerslag, temperatuur en zon van KNMI-stations per dag, maand of jaar, ook als klimaatgemiddelde en grafiek. Staat standaard uit en vraagt een gratis sleutel in `KNMI_API_KEY` | [KNMI](docs/knmi.md) |
| Monumenten | Of een adres een rijksmonument is of in een beschermd stads- of dorpsgezicht ligt, uit de open data van de RCE via PDOK. Staat standaard uit | [rijksmonumenten opzoeken](docs/erfgoed.md) |
| Europese aanbestedingen | Aankondigingen en gunningen boven de Europese drempels zoeken in TED. Staat standaard uit | [TED](docs/ted-aanbestedingen.md) |
| Word, PowerPoint en Excel | Een bestand laten maken in het sjabloon van de organisatie, desgewenst met een watermerk zoals *Concept*, of een geüpload of eerder gemaakt bestand laten aanpassen met behoud van de opmaak (per bestandstype aan of uit via `GOVCHAT_OFFICE_*_EDIT_ENABLED` of GovChat Admin) | [Office-documenten laten maken en aanpassen](docs/office-documenten.md) |
| Cijfers doorgeven | Opgehaalde cijfers in een grafiek of Excel-bestand zetten zonder dat de assistent ze overtypt. Instelbaar via `GOVCHAT_DATASETS_*` en GovChat Admin → Office-documenten → Datasets; het paneel gaat voor | [datasets](docs/datasets.md) |
| Documenten als bijlage | Vragen stellen over een geüploade PDF of een ander document. Gescande pagina's leest Tesseract op de eigen server, of desgewenst een OCR-model via LiteLLM (standaard uit, instelbaar via `DOCUMENT_OCR_*` en GovChat Admin). Grafieken en figuren in PDF's beschrijft het visionmodel van de assistent (standaard aan, uit te zetten via `DOCUMENT_FIGURES_*` en GovChat Admin) | [documenten in de chat](docs/chat-document-context.md), [tekstherkenning](docs/tekstherkenning.md) |
| Kleine hulpmiddelen | Rekenen, nieuws, feestdagen, datum en tijd | [hulpmiddelen van de assistent](docs/orchestrator-utility-tools.md) |
| Persoonsgegevens verbergen | Namen, adressen en nummers in een bericht vervangen door placeholders zoals `[PERSOON_1]` voordat het naar het taalmodel gaat; de gebruiker ziet de echte waarden. Staat standaard uit; aan via `ANONIMISEREN_CHAT_MASK_ENABLED` of GovChat Admin → Anonimiseren (het paneel wint), en met `ANONIMISEREN_CHAT_MASK_ALWAYS_ON` vast aan zodat gebruikers hem niet kunnen uitzetten | [persoonsgegevens verbergen in de chat](docs/persoonsgegevens-verbergen.md) |
| Dicteren | Een bericht inspreken, standaard in het Nederlands | [spraak-naar-tekst](docs/speech-to-text-language.md) |

Hoe de gebruiker een hulpmiddel ziet starten en klaar zijn, staat in [live aanroepen van hulpmiddelen](docs/live-tool-calling.md).

De assistent kan in één bericht meerdere hulpmiddelen na elkaar gebruiken, waarbij de uitkomst van het ene de invoer van het volgende is: bijvoorbeeld eerst cijfers ophalen, dan een grafiek en dan een document. Het maximale aantal stappen per bericht stel je in met `N8N_ORCHESTRATOR_MAX_STEPS` en in GovChat Admin onder Orchestrator → Tools combineren (het beheerpaneel wint). Zie [tools combineren](docs/orchestrator-tools-combineren.md).

In beeld en in gewone taal: [in de chat](https://govchat-nl.github.io/docs/functies/in-de-chat) en [modellen kiezen](https://govchat-nl.github.io/docs/functies/modellen-kiezen) op de website.

### Apps

Na het inloggen komt de gebruiker op een startscherm. Bovenaan staan het logo, een persoonlijke begroeting en rechtsboven het eigen account met instellingen; daaronder typt de gebruiker direct een vraag die in een nieuwe chat opent, kiest een app of gaat verder met recent werk. Ingeklapte blokken tonen wat de assistent kan en wat er nieuw is. Via het app-menu rechtsboven (ook met Ctrl+K) wissel je tussen de apps. De beheerder bepaalt welke apps en blokken er staan, zoals opgeslagen opdrachten, beginnen met een document, onderwerpen volgen en actielijsten uit vergaderingen (die vier standaard uit). Dat kan via `GOVCHAT_START_*` in [`.env.example`](.env.example) en via GovChat Admin → Apps; het paneel gaat voor. Zie [apps in het menu en op het startscherm](docs/apps-en-startscherm.md).

| App | Wat de gebruiker ermee doet | Meer informatie |
| --- | --- | --- |
| **Versimpelaar** | Een tekst herschrijven naar taalniveau B1 of B2, met bron en resultaat naast elkaar | [docs/versimpelaar.md](docs/versimpelaar.md), [via MCP](docs/versimpelaar-mcp.md) |
| **Vertaler** | Een tekst of document vertalen, met controle op getallen en beschermde woorden | [docs/vertaler.md](docs/vertaler.md) |
| **Vergelijken** | Twee versies van een verordening, beleidsnota of contract vergelijken in een was-wordt-tabel, met een Word-bestand voor het raadsvoorstel. De vergelijking gebruikt geen taalmodel; een toelichting per wijziging door AI is optioneel. Staat standaard uit; instelbaar via `VERGELIJKEN_*` en GovChat Admin | [docs/vergelijken.md](docs/vergelijken.md) |
| **Anonimiseren** | Persoonsgegevens en andere Woo-weigergronden in een PDF, Word-document, e-mail of afbeelding laten voorstellen, beoordelen en een gelakte PDF met inventarislijst maken. Elk gelakt bestand krijgt een eindcontrole voordat het wordt afgegeven. Staat standaard uit | [docs/anonimiseren.md](docs/anonimiseren.md) |
| **Alt-teksten** | Voorstellen voor alt-teksten bij losse afbeeldingen of bij de afbeeldingen in een Word-document of PDF, per stuk beoordelen en terugzetten in het document. Staat standaard uit; instelbaar via `ALT_TEKSTEN_*` en GovChat Admin | [docs/alt-teksten.md](docs/alt-teksten.md) |
| **Transcriptie** | Een vergadering opnemen, uitschrijven en er notulen, een actielijst of een samenvatting van maken | [docs/transcriptie.md](docs/transcriptie.md) |
| **Beleidskompas** | Een beleidsafweging maken in vier stappen (SiS 4.0). Stap 1 is uitgewerkt, de andere stappen zijn in ontwikkeling | |
| **Afbeeldingen maken** | Een illustratie laten maken. Staat standaard uit | |

Een resultaat uit de Versimpelaar, de Vertaler, Vergelijken of Transcriptie, of een antwoord in de chat, neemt de gebruiker met één klik mee naar de chat of een andere app. Zie [verder in een andere app](docs/verder-in-apps.md).

Elke app heeft op de website een eigen pagina met schermafbeeldingen: zie [apps](https://govchat-nl.github.io/docs/apps/overzicht).

### Bronnen en koppelingen

| Bron | Wat de assistent ermee kan | Meer informatie |
| --- | --- | --- |
| **Kennisbank** | Zoeken en lezen in documenten die de beheerder heeft gepubliceerd. Bronnen staan als klikbaar kaartje in de chat en openen in een leespaneel. Staat standaard uit | [beheerhandleiding](docs/document-library.md), [gebruikershandleiding](docs/document-library-user-guide.md), [klikbare bronnen](docs/kennisbank-bronnen-in-chat.md) |
| **OpenBesluitvorming** | Raads- en Statenstukken doorzoeken, met een aparte dienst voor tellingen | [ingest](docs/openbesluitvorming-ingestion.md), [statistieken](docs/openbesluitvorming-statistics-integration.md), [delen tussen omgevingen](docs/vectordatabases-synchroniseren.md) |
| **TOPdesk** | Kennisitems bevragen, met een controle op toegang. Optioneel | [TOPdesk-kennisitems](docs/topdesk-knowledge-items.md), [bedrijfsautorisatie](docs/topdesk-company-graph-security.md) |
| **Officiële bekendmakingen** | Vergunningen, verkeersbesluiten, verordeningen en Kamerstukken live zoeken, tellen en lezen via de open zoekdienst van KOOP. Er wordt niets bewaard. Staat standaard uit; instellingen via `N8N_BEKENDMAKINGEN_*` of GovChat Admin | [officiële bekendmakingen zoeken](docs/officiele-bekendmakingen.md) |

Wat elke koppeling doet, of ze standaard aan staat en wat er naar buiten gaat, staat op [koppelingen](https://govchat-nl.github.io/docs/functies/koppelingen).

### Beheer

Hoe GovChat-NL is opgezet, wie wat doet (functioneel beheerder, technisch beheerder, FG, CISO en AI-officer) en hoe een nieuwe functionaliteit via toetsing en een eigen [uitrolrepository](docs/uitrolrepository.md) bij je in gebruik komt, staat in [hoe het werkt](docs/hoe-het-werkt.md). De [beheerdocumentatie op de website](https://govchat-nl.github.io/docs/beheer/hoe-het-werkt) zet het beheerpaneel scherm voor scherm en alle omgevingsvariabelen bij elkaar.

Bijna elke instelling heeft een omgevingsvariabele als standaard en is daarnaast aan te passen in **GovChat Admin**. Hoe dat paneel is ingedeeld, staat in [het beheerpaneel](docs/beheerpaneel.md). Na de installatie laat het blok **Inrichting** op het overzicht zien wat nog op de standaard staat (zie [eerste stap na de installatie](docs/beheerpaneel.md#eerste-stap-na-de-installatie-inrichting)). De volgorde is: eerst GovChat Admin, dan de omgevingsvariabele, dan de standaard van GovChat-NL.

- **De assistent**: [naam in de chat](docs/orchestrator-display-name.md), [masterprompt](docs/orchestrator-prompt-management.md), [modelkeuze](docs/orchestrator-model-choice.md) en [beschrijvingen van hulpmiddelen](docs/tool-description-overrides.md).
- **Huisstijl en teksten**: [branding](docs/BRANDING.md), [linkpreviews](docs/LINK_PREVIEWS.md) (de voorbeeldkaart met eigen logo, naam en kleur bij een gedeelde link), de [waarschuwing onder de chatinvoer](docs/chat-disclaimer.md), de [handleiding voor gebruikers](docs/configurable-manual.md) en de [Nederlandse vertalingen](docs/TRANSLATIONS.md).
- **Wat gebruikers zien**: [zichtbaarheid van instellingen](docs/settings-visibility.md).
- **Kennisbronnen**: [voorgestelde openbare bronnen voor de crawler](docs/overheidscrawler-bronnen.md), zoals het Algoritmekader.
- **Bewaartermijnen en AVG**: [bewaarbeleid](docs/retention-policy.md) en [AVG-verzoeken](docs/avg-verzoeken.md): alle gegevens van één medewerker exporteren of verwijderen.
- **Archiefwet**: [archief en bewaartermijnen](docs/archief.md): gesprekken en transcripties als pakket met MDTO-metagegevens naar het DMS, bewaartermijnen in het beheerpaneel (`GOVCHAT_CHAT_RETENTION_HOURS` en verder, en `GOVCHAT_ARCHIEF_*`) en een verantwoording van elke vernietiging. Voor de archivaris: [GovChat-NL en de Archiefwet](docs/compliance/archiefwet.md).
- **Gebruikers informeren**: een [mededeling](docs/mededelingen.md) boven de chat en de apps, de [rondleiding voor nieuwe gebruikers](docs/rondleiding.md) en links naar [leeraanbod over AI](docs/leeraanbod-ai.md).
- **Kwaliteit volgen**: een [overzicht van de waardering](docs/inzicht-waardering.md) van antwoorden per week, model, app en hulpmiddel, zonder gespreksinhoud. Optioneel [stelt de chat feedback voor](docs/feedbacksuggesties.md) als een antwoord niet goed ging (`GOVCHAT_FEEDBACK_SUGGESTIONS_ENABLED`, standaard uit).
- **Verantwoorden**: een [maandoverzicht van gebruik en kosten](docs/inzicht-gebruik.md) met actieve gebruikers, gesprekken, apps, hulpmiddelen en kosten per model, te downloaden als CSV.
- **Fouten terugvinden**: elke foutmelding heeft een [referentiecode](docs/referentiecodes.md) die de helpdesk opzoekt in GovChat Admin of met `make referentie CODE=…`.
- **Toegang en controle**: [toegang tot apps](docs/toegang-tot-apps.md) per groep of gebruiker, de [statuspagina](docs/statuspagina.md), [metrics voor de eigen monitoring](docs/monitoring.md), het [wijzigingslogboek](docs/wijzigingslogboek.md) en de pagina [Beveiliging](docs/beveiliging.md) met aanmeldingen, een kaart per plaats, een controle van de instellingen en de actieve sessies, en de pagina [Signalering](docs/signalering.md) met meldingen per mail of webhook, doorsturen naar de SIEM en de leeftijd van sleutels. Op het [Dashboard](docs/dashboard.md) stelt elke beheerder zijn eigen overzicht samen uit blokken over beveiliging, gebruik en kosten, in een licht of donker thema, met een periodekiezer en tijdlijn, voorinstellingen en een maandrapport als PDF. Het dashboard herkent [mogelijke aanvallen](docs/beveiliging.md#mogelijke-aanvallen) zoals wachtwoord raden of een onmogelijke reis, met uitleg en advies, en toont op een wereldbol waar verbindingen vandaan komen. Op [Foutmeldingen](docs/referentiecodes.md) zie je hoe vaak elke soort fout voorkwam, en op [Gebruik](docs/inzicht-gebruik.md) hoeveel aanroepen van de hulpmiddelen van de assistent slaagden of mislukten.
- **Op de server**: [interne tokens](docs/interne-tokens.md), [serverspecifieke instellingen](docs/serverspecifieke-instellingen.md), [workflows gericht laden](docs/workflows-gericht-laden.md) en [instellingen vergelijken en overzetten tussen servers](docs/instellingen-vergelijken.md).

## Hoe zit het in elkaar?

GovChat-NL bouwt op bestaande open-source onderdelen en voegt daar de assistent, de apps en het beheerpaneel aan toe.

```mermaid
flowchart TB
    Gebruiker(["Medewerker"])
    SSO(["Microsoft Entra ID<br>(SSO)"])

    subgraph GovChat["GovChat-NL, in de eigen omgeving"]
        direction TB
        LibreChat["LibreChat<br>chat en startscherm"]
        Apps["GovChat Admin<br>apps en beheerpaneel"]
        Bridge["GovChat-bridge"]
        n8n["n8n<br>assistent en hulpmiddelen"]
        Qdrant[("Qdrant<br>doorzoekbare documenten")]
        LiteLLM["LiteLLM<br>toegang tot taalmodellen"]
    end

    Bronnen[("Bronnen<br>OpenBesluitvorming, TOPdesk")]
    Modellen(("Taalmodellen<br>aanbieder naar keuze"))

    Gebruiker --> LibreChat
    Gebruiker --> Apps
    SSO -. aanmelden .-> LibreChat
    LibreChat --> Bridge --> n8n
    n8n --> Qdrant
    n8n --> Bronnen
    n8n --> LiteLLM
    Apps --> LiteLLM
    LiteLLM --> Modellen
```

| Onderdeel | Rol binnen GovChat-NL |
| --- | --- |
| [LibreChat](https://www.librechat.ai/) | De webomgeving voor gesprekken, bestanden en aanmelden. |
| [GovChat-bridge voor n8n](https://github.com/GovChat-NL/n8n-openai-bridge) | Verbindt LibreChat met n8n en geeft door welk hulpmiddel er draait, zodat de gebruiker dat live ziet. |
| [n8n](https://github.com/n8n-io/n8n) | Hier draait de assistent als workflow. Elk hulpmiddel en elke koppeling is een eigen workflow, die je visueel kunt bekijken en aanpassen. |
| [LiteLLM](https://github.com/BerriAI/litellm) | Eén ingang naar de taalmodellen van de gekozen aanbieder, met sleutels, limieten en verbruik op één plek. |
| GovChat Admin | Het beheerpaneel en de backend van de apps. Onderdeel van deze repository. |
| [Qdrant](https://qdrant.tech/) | Opslag waarin documenten doorzoekbaar worden gemaakt. |
| [OpenBesluitvorming](https://github.com/ontola/openbesluitvorming) · [website](https://openbesluitvorming.nl/) | Openbare besluitvormingsinformatie, als bron voor de assistent. |
| [TOPdesk](https://www.topdesk.com/) | Optionele bron voor kennisitems. |
| [PDOK Locatieserver](https://www.pdok.nl/pdok-locatieserver) | Openbare bron van het Kadaster voor adressen, gebieden en percelen, als hulpmiddel van de assistent. Zie [docs/pdok-locaties.md](docs/pdok-locaties.md). |
| [Register van Overheidsorganisaties](https://organisaties.overheid.nl) | Openbaar register van BZK, bevraagd via de zoekdienst van KOOP. Zie [docs/overheidsorganisaties.md](docs/overheidsorganisaties.md). |
| [Algoritmeregister](https://algoritmes.overheid.nl) | Openbaar register van algoritmes van de overheid. Zie [docs/algoritmeregister.md](docs/algoritmeregister.md). |
| [RDW Open Data](https://opendata.rdw.nl) | Openbare voertuiggegevens bij een kenteken, zonder gegevens over eigenaren. Zie [docs/rdw-voertuiggegevens.md](docs/rdw-voertuiggegevens.md). |
| Microsoft Entra ID | Aanmelden met het account van de organisatie; vereist inrichting voor de eigen organisatie. |

Welke containers er draaien en waarvoor, staat in het [containeroverzicht](docs/services.md). De architectuur staat uitgebreider op de [website](https://govchat-nl.github.io/docs/architectuur/librechat).

## Hoe installeer je het?

GovChat-NL draait met Docker Compose, op een eigen server of in een cloudomgeving. Draait jouw organisatie Kubernetes volgens Haven, gebruik dan de Helm-chart; zie [GovChat-NL op Kubernetes](docs/kubernetes.md). De stappen hieronder brengen je van een lege machine naar een werkende chat met Docker Compose. Voor productie komt daar een aantal keuzes bij; die staan onder [Voordat je in productie gaat](#voordat-je-in-productie-gaat).

### Eerst even proberen?

Met alleen Docker zie je de chat binnen tien minuten werken op je eigen laptop, zonder modelaanbieder, sleutels of `.env`:

```sh
git clone https://github.com/govchat-nl/govchat-nl.git && cd govchat-nl
make demo
```

Dit start de kern met een nepmodel dat vaste voorbeeldantwoorden geeft en één verzonnen gebruiker. Het is niet voor productie en niet voor echte gegevens. Stoppen doe je met `make demo-stop`, alles opruimen met `make demo-wissen`. Zie [Demo zonder sleutels](docs/demo.md).

### Snel starten

Je hebt een Linux-server of werkstation nodig met Docker Engine en de Compose-plugin, `git`, `make` en internettoegang. Bij de eerste start bouwt Compose een paar images zelf; dat duurt enkele minuten.

1. **Maak de datamap aan.** De standaardplek is `/opt/librechat`; een andere plek stel je in met `GOVCHAT_DATA_ROOT`.

   ```sh
   sudo mkdir -p /opt/librechat/{data/mongodb,data/meilisearch,data/redis,data/litellm-postgres,uploads,logs/n8n,images,overlay/data,overlay/publish,overlay/document-ocr}
   ```

   Met het optionele profiel `rag` komt daar `data/pgvector` bij. De gegevens van n8n en Qdrant staan in Docker-volumes en niet in deze map.

2. **Maak een `.env`** met `make env` (kopieert [`.env.example`](.env.example); een bestaande `.env` blijft staan) en vul de waarden hieronder in. Deel of commit dit bestand nooit.

   Zet eerst `PUBLIC_BASE_URL` op het adres waarop gebruikers de chat openen, bijvoorbeeld `http://servernaam:3080`. De chat weigert elk ander adres. Laat je de standaardwaarde staan, dan werkt alleen `http://localhost:3080` op de server zelf of via een SSH-tunnel.

   | Variabele | Zo maak je een waarde |
   | --- | --- |
   | `CREDS_KEY` | `openssl rand -hex 32` (64 tekens) |
   | `CREDS_IV` | `openssl rand -hex 16` (32 tekens) |
   | `JWT_SECRET`, `JWT_REFRESH_SECRET`, `SESSION_SECRET`, `MEILI_MASTER_KEY`, `N8N_ENCRYPTION_KEY`, `ADMIN_SESSION_SECRET`, `LITELLM_SALT_KEY` | elk een eigen `openssl rand -hex 32` |
   | Wachtwoorden en tokens (`MONGO_ROOT_PASS`, `N8N_POSTGRES_PASSWORD`, `LITELLM_POSTGRES_PASSWORD`, `N8N_WEBHOOK_TOKEN`, `N8N_OPENAI_BRIDGE_BEARER_TOKEN`, `N8N_RUNNERS_AUTH_TOKEN`, `N8N_BASIC_AUTH_PASSWORD`, `GOVCHAT_ADMIN_PASSWORD`) | elk een lange, unieke waarde; vervang ook elke andere voorbeeldwaarde die met `change_me` begint |
   | `N8N_OWNER_EMAIL`, `N8N_OWNER_PASSWORD` | het account waarmee je in n8n inlogt; het wachtwoord heeft minstens één hoofdletter en één cijfer nodig |
   | `LITELLM_UI_PASSWORD` | het wachtwoord voor de beheerpagina van LiteLLM (gebruikersnaam: `LITELLM_UI_USERNAME`) |
   | `LITELLM_MASTER_KEY` | de beheersleutel van LiteLLM zelf; een lange, unieke waarde |
   | `LITELLM_API_KEY` | de sleutel waarmee LibreChat, n8n en de apps LiteLLM aanroepen. Bij een nieuwe installatie bestaat er nog geen eigen sleutel; gebruik dan dezelfde waarde als `LITELLM_MASTER_KEY` en vervang die later door een sleutel die je in LiteLLM aanmaakt |
   | `POSTGRES_PASSWORD` | alleen nodig met het profiel `rag` |

   **Sluit een taalmodel aan.** De meegeleverde [`litellm/config.yaml`](litellm/config.yaml) gaat uit van Azure OpenAI: vul `AZURE_OPENAI_API_BASE` en `AZURE_OPENAI_API_KEY` in. Heet je deployment anders dan in dat bestand of gebruik je een andere aanbieder, pas dan de regels `model:` aan. Laat de namen onder `model_name` staan (zoals `govchat-default` en `govchat-versimpelaar`), want de chat en de apps verwijzen ernaar.

   Draai daarna `make migraties FASE=voor-start`. Dat geeft elke interne functie een eigen token (zie [interne tokens](docs/interne-tokens.md)) en maakt de bestanden van de repository leesbaar voor de containers, ook als je server een strenge `umask` gebruikt (zie [Migraties](docs/migraties.md)).

   Bewaar `N8N_ENCRYPTION_KEY` en `CREDS_KEY` op een veilige plek: zonder die sleutels zijn opgeslagen inloggegevens na een herstel niet meer te lezen.

3. **Regel hoe de eerste gebruiker inlogt.** Standaard staan registreren en inloggen met e-mail en wachtwoord uit. Zonder SSO kan dan niemand inloggen. Kies één van deze twee:

   - **Lokaal uitproberen:** zet `DEV_SEED_ADMIN_ENABLED='true'` en kies een eigen `DEV_SEED_ADMIN_EMAIL` en `DEV_SEED_ADMIN_PASSWORD`. Bij het starten wordt die gebruiker aangemaakt. Zolang deze instelling aan staat, kan iedereen die de chat bereikt een account registreren. Gebruik dit dus niet in productie.
   - **Met de accounts van de organisatie:** richt SSO in met Microsoft Entra ID en vul `ENTRA_TENANT_ID`, `OPENID_CLIENT_ID`, `OPENID_CLIENT_SECRET` en `OPENID_SESSION_SECRET` in. Zie [SSO-configuratie](https://govchat-nl.github.io/docs/handleidingen/sso-configuratie) en [deploymentconfiguratie](docs/deployment-configuration.md).

4. **Controleer de configuratie en start.** Het profiel `admin-overlay` start GovChat Admin mee. Daarop draaien ook de apps (Versimpelaar, Vertaler, Vergelijken en Transcriptie) en een deel van de hulpmiddelen van de assistent.

   ```sh
   make controleer-config
   docker compose --env-file .env --profile admin-overlay up -d
   ```

   Het eerste commando meldt welke waarden uit stap 2 nog ontbreken, op de voorbeeldwaarde staan of een ongeldig formaat hebben, zonder waarden te tonen. Zie [configuratie controleren](docs/deployment-configuration.md#configuratie-controleren). `make up` doet die controle zelf ook en start niet bij een fout.

   Zonder `--profile admin-overlay` starten de chat, n8n, LiteLLM en het beheerpaneel van LibreChat wel, maar GovChat Admin niet. Dan werken de apps niet, en ook niet de hulpmiddelen die via GovChat Admin lopen, zoals grafieken, diagrammen en Office-documenten. `make up` start zonder dit profiel.

   Wil je alleen chatten, zonder n8n, de bridge, Tika en Qdrant? Start dan de kern met `make up-kern`, of zet in `.env` `COMPOSE_PROFILES=` en `LIBRECHAT_CONFIG_PATH='./librechat.kern.yaml'`. Welke profielen er zijn en hoe je onderdelen los aanzet, staat in [Kern en profielen](docs/kern-en-profielen.md). Functionaliteiten zoals de Versimpelaar en het Beleidskompas zet je aan met `GOVCHAT_FUNCTIONALITEITEN` of in GovChat Admin → Functionaliteiten; een nieuwe installatie begint met alles uit. Zie [Functionaliteiten](docs/functionaliteiten.md).

5. **Open de chat** op het adres uit `PUBLIC_BASE_URL` (standaard `http://localhost:3080`; de poort stel je in met `LC_PORT`).

De [`Makefile`](Makefile) bundelt de gebruikelijke commando's; `make help` toont ze allemaal.

### Waar log je in als beheerder?

| Ingang | Standaardadres | Waarvoor |
| --- | --- | --- |
| GovChat Admin | `http://127.0.0.1:3002` (`GOVCHAT_OVERLAY_ADMIN_PORT`) | De assistent, de apps, de kennisbank en de bewaartermijnen. Inloggen met het wachtwoord uit `GOVCHAT_ADMIN_PASSWORD`, of met een eigen account en rol via de identiteitsprovider (zie [beheerders en rollen](docs/beheerders-en-rollen.md)). Draait alleen met het profiel `admin-overlay`. |
| Beheerpaneel van LibreChat | `http://127.0.0.1:3100` (`ADMIN_PANEL_PORT`) | Gebruikers en instellingen van LibreChat zelf. Inloggen met een LibreChat-account met beheerrechten; de eerste gebruiker die wordt aangemaakt krijgt die. |
| LiteLLM | `http://127.0.0.1:4000` (`LITELLM_PORT`) | Modellen, sleutels en verbruik. Inloggen met `LITELLM_UI_USERNAME` en `LITELLM_UI_PASSWORD`. |
| n8n | standaard geen adres; met het optionele [`docker-compose.management.yml`](docker-compose.management.yml) op `http://127.0.0.1:5678` (`N8N_MANAGEMENT_PORT`) | Workflows en agents bekijken en aanpassen. Inloggen met `N8N_OWNER_EMAIL` en `N8N_OWNER_PASSWORD`. |

De beheeringangen luisteren alleen op de server zelf (`127.0.0.1`). Bereik ze via een SSH-tunnel, of zet er een reverse proxy met eigen authenticatie voor. Zie [deploymentconfiguratie](docs/deployment-configuration.md).

### Voordat je in productie gaat

- **HTTPS en toegang.** Zet een reverse proxy met TLS voor de chat en publiceer databases, n8n en LiteLLM niet op het internet. Zie [deploymentconfiguratie](docs/deployment-configuration.md) en [nginx-beveiliging](docs/nginx-security.md).
- **Aanmelden.** Gebruik SSO en zet de testgebruiker uit (`DEV_SEED_ADMIN_ENABLED='false'`).
- **Back-ups.** Plan `make backup` elke nacht in, versleutel met `GOVCHAT_BACKUP_GPG_RECIPIENT` en kopieer de back-up naar een plek buiten de server. `make restore` zet een complete installatie terug. Zie [back-up en herstel](docs/back-up-en-herstel.md).
- **Bewaartermijnen en privacy.** Stel het [bewaarbeleid](docs/retention-policy.md) in en leg met de modelaanbieder vast wat die bewaart en logt. Het [compliancepakket](docs/compliance/README.md) bevat sjablonen voor de DPIA, het verwerkingsregister, het Algoritmeregister en de BIO2, met de feiten van GovChat-NL al ingevuld.
- **Versies.** Elke uitgebrachte versie heeft een nummer zoals `26.12.0`, releasenotes en een sectie in het [wijzigingsoverzicht](CHANGELOG.md). Hoe dat werkt en welke versies beveiligingsfixes krijgen, staat in [Versies en releases](docs/releases.md) en [SECURITY.md](SECURITY.md#ondersteunde-versies).
- **Bijwerken.** Volg de [handleiding voor bijwerken](docs/bijwerken.md) en de [migraties](docs/migraties.md). Met [images uit CI](docs/images-uit-ci.md) hoef je op de server niet te bouwen; die images zijn ondertekend en hebben een SBOM, en je controleert ze met `make images-controleren`. Lees ook [LibreChat bijwerken](docs/librechat-upgrades.md) en de [uitrolnotities](UPGRADE.md) voordat je een nieuwe versie uitrolt.
- **Gezondheid, logboeken en geheugen.** Elke dienst heeft een healthcheck, containerlogs zijn begrensd en elke dienst heeft een geheugengrens die je in `.env` instelt (`GOVCHAT_LOG_*`, `GOVCHAT_MEM_*`). Kijk met `docker stats` of de grenzen bij je server passen. Zie [gezondheid, logboeken en geheugen](docs/deployment-configuration.md#gezondheid-logboeken-en-geheugen).
- **Aanpassen zonder de broncode te wijzigen.** Hostnamen, bindadres, datamap, netwerk, SSO en beheerpaden zijn instelbaar. Zie [deploymentconfiguratie](docs/deployment-configuration.md).

## In de praktijk

GovChat-NL is begonnen bij de Provincie Limburg en wordt nu door meerdere provincies en gemeenten samen ontwikkeld. Op de website staan praktijkverhalen van de [Provincie Limburg](https://govchat-nl.github.io/docs/implementaties/provincie-limburg), de [Gemeente Meierijstad](https://govchat-nl.github.io/docs/implementaties/gemeente-meierijstad) en de [Gemeente Nijmegen](https://govchat-nl.github.io/docs/implementaties/gemeente-nijmegen). Die verhalen gaan grotendeels over de vorige versie, die op OpenWebUI draaide.

De Provincie Limburg draait sinds 7 december 2026 de nieuwe stack met LibreChat en n8n. Ze deelt de geanonimiseerde [Data Protection Impact Assessment (DPIA)](docs/dpia.md) voor die versie als voorbeeld. Die DPIA vervangt geen eigen beoordeling: elke organisatie blijft zelf verantwoordelijk voor de eigen naleving van de AVG.

## Meedoen

- **Meepraten.** Een stuurgroep van overheidsorganisaties bepaalt de koers; elke organisatie heeft één stem. Hoe dat werkt en hoe je aansluit, staat bij [governance](https://govchat-nl.github.io/docs/visie/governance). Wie maintainer is, hoe besluiten vallen, hoe een grote wijziging wordt besproken en hoe het roadmapoverleg werkt, staat in [GOVERNANCE.md](GOVERNANCE.md) en [MAINTAINERS.md](MAINTAINERS.md).
- **Zien wat er komt.** De [roadmap](https://govchat-nl.github.io/docs/visie/roadmap) laat zien waar de community aan werkt.
- **Elkaar vinden.** Op de website staat [wie GovChat-NL gebruikt](https://govchat-nl.github.io/docs/community/wie-gebruikt-govchat-nl), verschijnt bij elke versie een [releasebericht](https://govchat-nl.github.io/nieuws) en staan de [community-bijeenkomsten](https://govchat-nl.github.io/docs/community/bijeenkomsten) met een demo en het roadmapoverleg, elk kwartaal.
- **Bijdragen.** Maak een branch vanaf `dev` en open een pull request naar `dev`. Lees eerst [bijdragen](CONTRIBUTING.md) en de [werkregels](AGENTS.md), en voor een nieuw hulpmiddel of een nieuwe koppeling [bijdragen aan agents en workflows](agents/CONTRIBUTING.md).
- **Vragen en meldingen.** Stel een vraag in [Discussions](https://github.com/govchat-nl/govchat-nl/discussions) en meld een fout of wens met [een issueformulier](https://github.com/govchat-nl/govchat-nl/issues/new/choose). Iedereen die meedoet, houdt zich aan de [gedragscode](CODE_OF_CONDUCT.md).
- **Een kwetsbaarheid melden.** Doe dat volgens [SECURITY.md](SECURITY.md), niet in een openbaar issue.

## Documentatie

- [Overzicht van alle documentatie](docs/README.md), ingedeeld per lezer en onderwerp
- [Hoe het werkt, en waarom zo](docs/hoe-het-werkt.md): de opzet, de rollen, de uitrol en de versies
- [Beheerdocumentatie op de website](https://govchat-nl.github.io/docs/beheer/hoe-het-werkt): het beheerpaneel scherm voor scherm, alle omgevingsvariabelen en de deploymentopties
- [Website](https://govchat-nl.github.io/), met de [architectuur](https://govchat-nl.github.io/docs/architectuur/librechat), de [omgevingsvariabelen](https://govchat-nl.github.io/docs/handleidingen/librechat-omgevingsvariabelen) en de [snelle start](https://govchat-nl.github.io/docs/handleidingen/librechat-pre-release)
- [Kwaliteit en beveiliging van de repository](docs/kwaliteit-en-beveiliging.md)
- [LibreChat-overrides](docs/OVERRIDES.md)
- [Bridge voor n8n](https://github.com/GovChat-NL/n8n-openai-bridge)

De oude OpenWebUI-installatie staat in [GovChat-NL-legacy](https://github.com/GovChat-NL/GovChat-NL-legacy). Gesprekken, accounts en configuratie uit die installatie worden niet automatisch naar LibreChat overgezet.

## Licentie

GovChat-NL is beschikbaar onder de [European Union Public Licence v. 1.2](LICENSE) (EUPL-1.2).
Onderdelen van derden, zoals LibreChat en n8n, houden hun eigen licentie.

Per bestand staat vast welke licentie geldt, volgens de [REUSE-standaard](https://reuse.software). De uitzonderingen
op de EUPL-1.2 staan in [`REUSE.toml`](REUSE.toml) en de licentieteksten in [`LICENSES/`](LICENSES/):

- `agents/` valt onder Apache-2.0, omdat die map uit een eigen repository met die licentie komt.
- Het Nederlandse OCR-taalmodel in `services/tika/` valt onder Apache-2.0 (tesseract-ocr/tessdata).
- De patches in `overlay/native/` passen LibreChat aan en vallen onder de MIT-licentie van LibreChat.
- De [gedragscode](CODE_OF_CONDUCT.md) is een bewerking van de Contributor Covenant en valt onder CC BY 4.0.
- De bestanden `scripts/n8n-*.patched.js` zijn aangepaste n8n-bestanden en vallen onder de
  Sustainable Use License van n8n. Die staat gebruik binnen de eigen organisatie toe, maar beperkt commercieel aanbieden.

Voeg je een bestand toe dat niet onder de EUPL-1.2 valt, zet het dan in `REUSE.toml`. De Kwaliteitschecks controleren
dit met `reuse lint`.
