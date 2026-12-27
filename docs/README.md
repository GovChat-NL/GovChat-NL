# Documentatie van GovChat-NL

Dit is het overzicht van alle documentatie in deze repository. Zoek eerst je rol op, en daarna het onderwerp.

De uitleg voor gebruikers en beslissers staat op de website: [govchat-nl.github.io](https://govchat-nl.github.io/). Daar staan ook de architectuur, de snelle start en de lijst met omgevingsvariabelen.

Een deel van de documenten is in het Engels geschreven. Dat staat er dan bij. Nieuwe documentatie schrijven we in het Nederlands; zie de [werkregels](../AGENTS.md).

## Eerst: hoe het werkt

| Document | Waarvoor |
| --- | --- |
| [Hoe het werkt, en waarom zo](hoe-het-werkt.md) | De opzet (kern en functionaliteiten), de rollen volgens het drieslagmodel, de uitrol, test en productie, en de versies |
| [De uitrolrepository](uitrolrepository.md) | Een eigen repository met de versie, de functionaliteiten en de instellingen van je organisatie, met een [voorbeeld](voorbeelden/uitrolrepository/README.md) |
| [Toetsvragen per functionaliteit](toetsvragen.md) | De vragen voor FG, CISO en AI-officer voordat een functionaliteit aan gaat |

De [beheerdocumentatie op de website](https://govchat-nl.github.io/docs/beheer/hoe-het-werkt) zet dit bij elkaar met het beheerpaneel scherm voor scherm en alle omgevingsvariabelen.

## Ik wil GovChat-NL installeren

| Document | Waarvoor |
| --- | --- |
| [Demo zonder sleutels](demo.md) | Met `make demo` binnen tien minuten rondkijken op je laptop, zonder modelaanbieder, sleutels of `.env`; niet voor productie |
| [README](../README.md#snel-starten) | Snel starten: van lege server naar een werkende chat |
| [Containers](services.md) | Welke containers er draaien, en welke optioneel zijn |
| [Kubernetes (Haven)](kubernetes.md) | GovChat-NL met de Helm-chart installeren op een Kubernetes-cluster, met dezelfde instellingen als bij Docker Compose |
| [Functionaliteiten](functionaliteiten.md) | Functionaliteiten zoals de Versimpelaar los aan- of uitzetten, en wat een nieuwe functionaliteit moet meebrengen |
| [Kern en profielen](kern-en-profielen.md) | Alleen de chat draaien, of onderdelen zoals de orkestrator los aanzetten met `COMPOSE_PROFILES` |
| [Deploymentconfiguratie](deployment-configuration.md) | Hostnamen, bindadres, datamap, netwerk, SSO en beheerpaden instellen zonder de broncode aan te passen |
| [Beveiliging van de reverse proxy](nginx-security.md) | Limieten, afgesloten routes en afscherming van afbeeldingen per gebruiker; wat je vóór productie op de proxy instelt |
| [Bewaarbeleid](retention-policy.md) | Hoe lang gesprekken en bestanden bewaard blijven |
| [DPIA van de Provincie Limburg](dpia.md) | Een vastgestelde DPIA voor GovChat-NL met LibreChat en n8n, als voorbeeld voor je eigen beoordeling |
| [Intern bedrijfsbeleid en MCP](internal-company-deployment.md) (Engels) | Wie de interne agent en interne hulpmiddelen krijgt, en een lokaal MCP-register |
| [LibreChat bijwerken](librechat-upgrades.md) (Engels) | Een nieuwe versie van LibreChat gecontroleerd uitrollen |
| [Vooruitblik op een nieuwe LibreChat](librechat-vooruitblik.md) | Vóór een release al zien welke aanpassingen van GovChat-NL op de komende LibreChat niet meer passen |
| [Uitrolnotities](../UPGRADE.md) | Aandachtspunten bij eerdere uitrolstappen |
| [Back-up en herstel](back-up-en-herstel.md) | Met `make backup` alles veiligstellen en met `make restore` een complete installatie terugzetten, inplannen en versleutelen |
| [Bijwerken](bijwerken.md) | Een nieuwe versie uitrollen in zeven stappen, met terugdraaien en veelvoorkomende problemen |
| [Versies en releases](releases.md) | Het versieschema, het ritme, waar je de versie ziet, vastgepinde images en hoe een release wordt gemaakt |
| [Migraties bij het bijwerken](migraties.md) | Scripts voor handelingen bij een nieuwe versie |
| [Images uit CI](images-uit-ci.md) | Kant-en-klare images gebruiken in plaats van op de server bouwen |
| [Interne tokens](interne-tokens.md) | Eén token per interne functie |
| [Serverspecifieke instellingen](serverspecifieke-instellingen.md) | Eén vaste plek voor wat per server verschilt |
| [Workflows gericht laden](workflows-gericht-laden.md) | Workflows laden en bewust uit laten |
| [Instellingen vergelijken en overzetten](instellingen-vergelijken.md) | Instellingen van GovChat Admin tussen servers vergelijken en van de testserver naar productie overzetten |

## Ik beheer een installatie

Bijna elke instelling heeft een omgevingsvariabele als standaard en is daarnaast aan te passen in GovChat Admin. Het paneel gaat voor. Hoe lang gesprekken en bestanden bewaard blijven, staat in het [bewaarbeleid](retention-policy.md).

| Document | Waarvoor |
| --- | --- |
| [Het beheerpaneel](beheerpaneel.md) | De indeling van GovChat Admin en hoe je er een pagina aan toevoegt |
| [Compliancepakket](compliance/README.md) | Sjablonen voor DPIA, verwerkingsregister, Algoritmeregister en BIO2, en een document over de Archiefwet, met de feiten van GovChat-NL al ingevuld |
| [Instellingen per scherm](beheerpaneel-instellingen.json) | Per scherm van GovChat Admin de omgevingsvariabelen, het opslagbestand en hoe je teruggaat naar `.env`; de website leest dit bestand |

### De assistent

| Document | Waarvoor |
| --- | --- |
| [Naam in de chat](orchestrator-display-name.md) | De naam waaronder de assistent antwoordt |
| [Modelkeuze](orchestrator-model-choice.md) | De modellen Luna, Terra en Sol en wat erachter zit |
| [Uitwijkmodel](uitwijkmodel.md) | Een ander model laten invallen als een model niet reageert of een limiet bereikt, met de afweging voor privacy en contracten |
| [Masterprompt](orchestrator-prompt-management.md) | De inhoudelijke instructie van de assistent beheren |
| [Hulpmiddelen](orchestrator-utility-tools.md) | Rekenmachine, nieuws, feestdagen, tijd, grafieken, diagrammen, wetten, de registertools en de externe koppelingen aan- of uitzetten |
| [Tools combineren](orchestrator-tools-combineren.md) | Meerdere hulpmiddelen na elkaar in één bericht, en het maximale aantal stappen instellen |
| [Beschrijvingen van hulpmiddelen](tool-description-overrides.md) | De tekst aanpassen waarmee de assistent een hulpmiddel kiest |
| [Live aanroepen van hulpmiddelen](live-tool-calling.md) (Engels) | Hoe de kaarten van hulpmiddelen in de chat werken |

### Functies in de chat

| Document | Waarvoor |
| --- | --- |
| [Grafieken en kerncijfers](grafieken-in-de-chat.md) | Cijfers in beeld, en waarom dat veilig is |
| [Persoonsgegevens verbergen](persoonsgegevens-verbergen.md) | Namen en nummers als placeholder naar het taalmodel, met de echte waarden in beeld |
| [Procesdiagrammen en beslisbomen](procesdiagrammen-in-de-chat.md) | Een proces laten tekenen |
| [Wetten en regelingen opzoeken](wetten-opzoeken.md) | De geldende tekst van een wetsartikel, met link en datum |
| [Lokale regelgeving opzoeken](lokale-regelgeving.md) | Verordeningen, beleidsregels en mandaatbesluiten van gemeenten, provincies en waterschappen, met link en datum |
| [CBS-cijfers opzoeken](cbs-statline.md) | Officiële cijfers uit CBS StatLine, hybride zoeken, nachtelijke sync en doorgeven aan grafiek of Excel |
| [Overheidsorganisaties opzoeken](overheidsorganisaties.md) | Adressen en registerlink van een overheidsorganisatie, en organisaties per soort en provincie |
| [Zoeken in het Algoritmeregister](algoritmeregister.md) | Registraties van algoritmes van andere overheden zoeken en lezen |
| [Voertuiggegevens opzoeken bij de RDW](rdw-voertuiggegevens.md) | Openbare gegevens bij een kenteken, zoals brandstof en emissieklasse |
| [Wettenindex](wettenindex.md) | Wetsartikelen vinden zonder de wet te kennen: de nachtelijke index, kosten, toets en meting |
| [Officiële bekendmakingen zoeken](officiele-bekendmakingen.md) | Vergunningen, verkeersbesluiten, verordeningen en Kamerstukken live zoeken, tellen en lezen bij KOOP |
| [Adressen en gebieden opzoeken bij PDOK](pdok-locaties.md) | Adressen, postcodes, gemeenten, wijken, buurten en percelen opzoeken in de Locatieserver van het Kadaster |
| [Omgevingsloket (DSO)](omgevingsloket.md) | Omgevingsdocumenten en regels op een locatie opzoeken in het Digitaal Stelsel Omgevingswet, met eigen API-sleutel |
| [Externe koppelingen](externe-koppelingen.md) | Overzicht van Rechtspraak, KVK, Ruimtelijke plannen, KNMI, Erfgoed en TED: sleutels, uitgaand verkeer, aanzetten en het besluit per leefomgevingsbron |
| [Uitspraken opzoeken bij de Rechtspraak](rechtspraak.md) | Uitspraken van de Raad van State en andere hoogste rechters, met ECLI en link |
| [KVK Handelsregister](kvk-handelsregister.md) | Rechtsvorm en activiteiten op KVK-nummer uit de open dataset; zoeken op naam met eigen sleutel; persoonsgegevens en doelbinding |
| [Bestemmingsplannen opzoeken](ruimtelijke-plannen.md) | Bestemmingsplan, bestemming en bouwhoogte op een adres via de Ruimtelijke Plannen API |
| [Weer- en klimaatgegevens van het KNMI](knmi.md) | Neerslag, temperatuur en zon per station, per dag, maand of jaar, met grafiek en Excel |
| [Rijksmonumenten opzoeken](erfgoed.md) | Rijksmonumenten, beschermde gezichten en werelderfgoed op een adres, via PDOK |
| [Europese aanbestedingen in TED](ted-aanbestedingen.md) | Aankondigingen en gunningen boven de Europese drempels zoeken |
| [Office-documenten](office-documenten.md) | Word, PowerPoint en Excel laten maken, met sjablonen |
| [Datasets](datasets.md) | Cijfers tijdelijk bewaren en zonder overtypen in een grafiek of Excel-werkmap zetten |
| [Documentbijlagen](chat-document-context.md) | Hoe een bijlage tekst wordt voor de assistent |
| [Uploads via Tika](tika-upload-processing.md) (Engels) | Optionele verwerking van documenten bij het uploaden |
| [Tekstherkenning in documentuploads](tekstherkenning.md) | Gescande pagina's lezen met Tesseract of een OCR-model via LiteLLM, en afbeeldingen in PDF's laten beschrijven |
| [Excel-bestanden met macro's](macro-excel-uploads.md) | Wat er met zulke uploads gebeurt |
| [Spraak-naar-tekst](speech-to-text-language.md) | De standaardtaal van de microfoonknop |
| [Projecten in LibreChat v0.8.9](librechat-v0.8.9-projects.md) | Projectinstructies en projectbestanden, opt-in |
| [LibreChat v0.9.0-rc1 uitproberen](librechat-v0.9.0-rc1.md) | De release candidate op een testserver, wat GovChat-NL ervoor heeft aangepast en welke nieuwe functies via de orkestrator werken |

### Apps

| Document | Waarvoor |
| --- | --- |
| [Versimpelaar](versimpelaar.md) | Gebruik, privacy en instellingen |
| [Beleidskompas](beleidskompas.md) | Gebruik, opslag en instellen |
| [Afbeeldingen maken](afbeeldingen-maken.md) | Aanzetten, grenzen en bewaren |
| [Versimpelaar: API](versimpelaar-api.md) (Engels) | De backend en de koppeling met n8n |
| [Vertaler](vertaler.md) | Gebruik, controles, privacy en instellingen |
| [Transcriptie](transcriptie.md) | Functies, architectuur, limieten en instellingen |
| [Anonimiseren](anonimiseren.md) | Documenten lakken voor Woo-openbaarmaking |
| [Alt-teksten](alt-teksten.md) | Alt-teksten bij afbeeldingen, ook in Word en PDF: gebruik, privacy en instellingen |
| [Versimpelaar via MCP](versimpelaar-mcp.md) | De Versimpelaar gebruiken vanuit andere agents en chats |
| [Verder in een andere app](verder-in-apps.md) | Een resultaat meenemen naar de chat of een andere app |

### Kennisbank en bronnen

| Document | Waarvoor |
| --- | --- |
| [Documentbibliotheek: beheer](document-library.md) (Engels) | De kennisbank inrichten, vullen en terugdraaien |
| [Documentbibliotheek: gebruik](document-library-user-guide.md) | Hoe een gebruiker de kennisbank bevraagt |
| [Klikbare bronnen](kennisbank-bronnen-in-chat.md) | Bronkaartjes en het leespaneel in de chat |
| [Openbare bronnen voor de crawler](overheidscrawler-bronnen.md) | Voorgestelde kennisbronnen van de overheid, zoals het Algoritmekader, met één klik toevoegen |
| [OpenBesluitvorming: ingest](openbesluitvorming-ingestion.md) (Engels) | Volledige documenten verwerken: starten, hervatten, status |
| [OpenBesluitvorming: statistieken](openbesluitvorming-statistics-integration.md) (Engels) | Tellingen in de chat, los van zoeken |
| [OpenBesluitvorming: documentpreviews](openbesluitvorming-public-links.md) | Optionele koppeling met het publieksportaal van iBabs voor links naar documenten; staat standaard uit |
| [OpenBesluitvorming: overdracht](openbesluitvorming-transfer.md) (Engels) | Een verwerkte verzameling overzetten naar een andere server |
| [Vectordatabases synchroniseren](vectordatabases-synchroniseren.md) | Gevulde Qdrant-collecties van prod regelmatig naar dev brengen via een private GitHub-repository |
| [TOPdesk-kennisitems](topdesk-knowledge-items.md) | Kennisitems indexeren en bevragen |
| [TOPdesk: autorisatie](topdesk-company-graph-security.md) (Engels) | De controle op toegang tot kennisitems |
| [JEMS als MCP-voorbeeld](jems-entra.md) (Engels) | Een externe bron via het MCP-register |

### Huisstijl, teksten en wat gebruikers zien

| Document | Waarvoor |
| --- | --- |
| [Branding](BRANDING.md) | Huisstijlopties en eigen logo's |
| [Linkpreviews](LINK_PREVIEWS.md) | Voorbeeldkaart met eigen logo, naam en kleur bij gedeelde links |
| [Apps in het menu en op het startscherm](apps-en-startscherm.md) | Waar de lijst met apps vandaan komt en hoe je haar aanpast |
| [Waarschuwing onder de chat](chat-disclaimer.md) | De tekst onder het invoerveld |
| [Handleiding voor gebruikers](configurable-manual.md) (Engels) | De ingebouwde handleiding aanpassen en publiceren |
| [Nederlandse vertalingen](TRANSLATIONS.md) | De vertaling van de LibreChat-interface |
| [Zichtbaarheid van instellingen](settings-visibility.md) | Welke instellingen gebruikers zien; de [volledige lijst](settings-visibility-catalog.md) (Engels) |
| [Zichtbaarheid op v0.8.9](settings-visibility-v0.8.9.md) | Hetzelfde voor LibreChat v0.8.9; de [volledige lijst](settings-visibility-catalog-v0.8.9.md) (Engels) |
| [Zichtbaarheid op v0.9.0-rc1](librechat-v0.9.0-rc1.md#zichtbaarheid-van-instellingen) | Hetzelfde voor de release candidate; de [volledige lijst](settings-visibility-catalog-v0.9.0-rc1.md) (Engels) |
| [Mededelingen](mededelingen.md) | Een korte mededeling boven de chat en de apps |
| [Rondleiding](rondleiding.md) | De rondleiding voor nieuwe gebruikers, de controlevragen en Wat is er nieuw na een update |
| [Leeraanbod over AI](leeraanbod-ai.md) | Links naar cursussen over AI na de rondleiding en in de handleiding, met een voorbeeldlijst |
| [Toegang tot apps](toegang-tot-apps.md) | Per app bepalen welke groepen of gebruikers hem mogen gebruiken |
| [Statuspagina](statuspagina.md) | Zien of de onderdelen bereikbaar zijn |
| [Beheerders en rollen](beheerders-en-rollen.md) | Beheerders met hun eigen account laten aanmelden, met een rol per groep |
| [Eigen monitoring](monitoring.md) | Verzoeken, antwoordtijden en fouten in Prometheus en Grafana, met voorbeelddashboard en meldingen |
| [Wijzigingslogboek](wijzigingslogboek.md) | Aanmeldingen en wijzigingen in het beheerpaneel |
| [Dashboard en maandrapport](dashboard.md) | Een eigen dashboard met blokken en voorinstellingen (Cybersecurity, Gebruik, Kosten), een standaardindeling voor iedereen en een maandrapport als PDF |
| [Beveiliging](beveiliging.md) | Aanmeldingen, kaart per plaats, controle van de instellingen, sessies afmelden en het paneel beperken tot vaste netwerken |
| [Signalering](signalering.md) | Signalen, leeftijd van sleutels, meldingen per mail of webhook en doorsturen naar de SIEM |
| [Toegankelijkheid](toegankelijkheid.md) | Hoe GovChat-NL op WCAG wordt getoetst, wat het onderzoek opleverde en wat je zelf nog toetst |
| [Voorbeeld-toegankelijkheidsverklaring](toegankelijkheidsverklaring.md) | Een verklaring om over te nemen voor je eigen installatie |
| [AVG-verzoeken](avg-verzoeken.md) | Inzage en verwijdering van alle gegevens van één medewerker, en waar GovChat die gegevens bewaart |
| [Archief en bewaartermijnen](archief.md) | Gesprekken en transcripties als pakket met MDTO-metagegevens naar het DMS, bewaartermijnen instellen en de verantwoording van vernietiging |

### Inzicht en ondersteuning

| Document | Waarvoor |
| --- | --- |
| [Referentiecodes bij foutmeldingen](referentiecodes.md) | Een fout terugvinden met de code die een gebruiker bij een melding noemt |
| [Waardering van antwoorden](inzicht-waardering.md) | Zien of gebruikers de antwoorden beter of slechter waarderen, zonder gespreksinhoud |
| [Feedback voorstellen](feedbacksuggesties.md) | De chat een kant-en-klare feedback laten voorstellen als een antwoord niet goed ging |
| [Gebruik en kosten per maand](inzicht-gebruik.md) | Actieve gebruikers, gesprekken, gebruik per app en hulpmiddel en kosten per model, met CSV-export |

## Ik wil bijdragen of iets bouwen

| Document | Waarvoor |
| --- | --- |
| [Werkregels](../AGENTS.md) | Branches, PR's, tests en documentatie, voor mensen en AI-assistenten |
| [Bijdragen](../CONTRIBUTING.md) | Hoe je bijdraagt aan GovChat-NL |
| [Een app aansluiten](apps/aansluiten.md) | Een eigen app op GovChat aansluiten |
| [End-to-end tests](../tests/e2e/README.md) | De hele keten testen |
| [Gebruikersronde](gebruikersronde.md) | Gesimuleerde gebruikers klikken GovChat door, op de teststack en op de devserver |
| [Toegankelijkheid](toegankelijkheid.md) | De toegankelijkheidstoets in CI en de regels voor nieuwe schermen |
| [Bijdragen aan agents en workflows](../agents/CONTRIBUTING.md) | Een hulpmiddel of workflow toevoegen |
| [Een tool toevoegen](tool-toevoegen.md) | Stappengids voor een nieuwe utility-tool |
| [Agent-workflows](../agents/README.md) | Wat er in `agents/` staat |
| [Kwaliteit en beveiliging](kwaliteit-en-beveiliging.md) | De controles in CI en hoe je ze lokaal draait |
| [Overlays en overrides](OVERRIDES.md) | Waar GovChat-NL LibreChat aanvult of overschrijft |
| [Handleiding: ontwikkelen](manual-development.md) | De handleiding bouwen en controleren; zie ook [frontend](manual-frontend.md) en [grenzen](manual-completion.md) (alle drie Engels) |
| [Een kwetsbaarheid melden](../SECURITY.md) | Niet in een openbaar issue |

## Achtergrond en verslagen

Deze documenten leggen een ontwerpkeuze, een contract tussen onderdelen of een eenmalige controle vast. Je hebt ze nodig als je aan dat onderdeel werkt. De meeste zijn in het Engels; bij Nederlandse documenten staat dat erbij.

| Onderwerp | Documenten |
| --- | --- |
| Documentbibliotheek | [koppeling met workflows](document-library-workflow-integration.md), [validatie](document-library-validation.md), [review van foutmeldingen](document-library-error-review.md) (Nederlands) |
| OpenBesluitvorming | [volgorde en observatie van de ingest](openbesluitvorming-ingest-observation.md), [PDF per pagina uitlezen](pagewise-pdf-extraction.md), [nachtelijke sync bijwerken](nightly-sync-observability-upgrade.md), [ontwerp van de ingesthistorie](ingest-history-insights.md) |
| TOPdesk | [journaalcontract](topdesk-controller-contract.md), [pagineringscontract](topdesk-pagination-contract.md), [betrouwbaarheid van de ingest](topdesk-ingest-observability.md) |
| Uploads via Tika | [lokale testpagina](tika-local-app.md), [stand van het herstel](tika-upload-repair-status.md), [overdrachtsnotities](tika-upload-handoff.md) |
| LibreChat-versies | [v0.8.8: upgrade](librechat-v0.8.8-upgrade.md) (Nederlands), [v0.8.8: uitrol](librechat-v0.8.8-rollout.md) (Nederlands), [instellingen van upstream](settings-upstream-inventory.md), [projecten in productie](projects-rag-production-runbook.md) |
| Transcriptie | [meting van de spraakserver en voorstel voor capaciteit](transcriptie-capaciteit.md) (Nederlands) |
| Overig | [afbeelding naar afbeelding](image-to-image-evaluation.md), [verhuizing naar één repository](monorepo-migration.md), [PR 13 aansluiten op dev](pr13-merge-resolution.md) (Nederlands) |
