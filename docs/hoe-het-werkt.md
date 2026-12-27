# Hoe GovChat-NL werkt, en waarom zo

Dit document legt de opzet van GovChat-NL uit voor een organisatie die het wil gebruiken: waaruit het bestaat, wie wat doet, hoe een nieuwe functionaliteit of versie bij jou in gebruik komt, en waarom het zo is ingericht. De technische details staan in de documenten waarnaar dit document verwijst.

Een deel hiervan werkt al zo, een deel is de afspraak waar we naartoe werken. Bij elk onderdeel staat welke van de twee het is.

## Waarom het zo is opgezet

Een overheidsorganisatie moet precies weten wat er bij haar draait. Een AI-toepassing raakt aan privacy, informatiebeveiliging en de AI-verordening (AI Act). Daarom gelden drie uitgangspunten:

1. **Je weet wat er draait.** Elke organisatie draait GovChat-NL in haar eigen omgeving, met haar eigen taalmodellen. Wat er draait, welke versie en met welke instellingen, is na te gaan.
2. **Een functionaliteit staat pas aan na een toets.** Een nieuwe functionaliteit staat na installatie uit. Ze gaat pas aan als de organisatie haar heeft laten toetsen op privacy, beveiliging en de AI Act.
3. **Elke organisatie besluit zelf.** GovChat-NL levert de software, de beschrijving en de antwoorden voor de toets. Het besluit om iets aan te zetten neemt de organisatie. Zie ook [governance](https://govchat-nl.github.io/docs/visie/governance): de stuurgroep legt geen keuzes op.

## Waaruit het bestaat

| Onderdeel | Wat het is | Hoe je het aanzet |
|---|---|---|
| **De kern** | De chat (LibreChat), de assistent (de orkestrator in n8n), de koppeling met de taalmodellen (LiteLLM), de opslag en het beheerpaneel GovChat Admin. | Staat altijd aan. Zie [containers](services.md). |
| **Een functionaliteit** | Iets wat je los kunt aanzetten: een app (Versimpelaar, Vertaler, Vergelijken, Transcriptie, Anonimiseren, Beleidskompas), een hulpmiddel van de assistent (grafieken, nieuws, feestdagen), of een bron (de kennisbank, OpenBesluitvorming, TOPdesk). | Met een schakelaar in `.env` of in GovChat Admin, en soms met een extra Compose-bestand of profiel. |
| **De instellingen** | Wat per organisatie verschilt: welke functionaliteiten aan staan, teksten, bewaartermijnen, modelkeuze. | In `.env` als standaard, en in GovChat Admin. Het beheerpaneel gaat voor. Zie [instellingen op de website](https://govchat-nl.github.io/docs/beheer/instellingen). |
| **De geheimen en adressen** | Wachtwoorden, sleutels, adressen van modellen en diensten. | Alleen in `.env` op de server. Nooit in de repository en nooit in het beheerpaneel. |

**Wat er nu is.** De meeste functionaliteiten hebben een schakelaar (bijvoorbeeld `VERTALER_ENABLED`, `ANONIMISEREN_ENABLED`, `N8N_ORCHESTRATOR_ENABLE_CHART`) en een eigen document in [`docs/`](README.md). Onderdelen met een eigen dienst staan in een apart Compose-bestand (bijvoorbeeld `docker-compose.anonimiseren.yml`) of profiel. Workflows die je bewust uit wilt laten, zet je in `N8N_DISABLED_WORKFLOWS` (zie [workflows gericht laden](workflows-gericht-laden.md)). Wie welke app mag gebruiken, stel je in onder [toegang tot apps](toegang-tot-apps.md).

**Waar we naartoe werken.** Elke functionaliteit wordt een los pakket dat alles meebrengt wat nodig is, standaard uit staat en helemaal weg is als hij uit staat. De eisen daarvoor staan in [CONTRIBUTING.md](../CONTRIBUTING.md#eisen-aan-een-functionaliteit).

## Wie doet wat

We volgen het drieslagmodel uit het beheer van informatievoorziening:

| Laag | Raamwerk | Bij GovChat-NL |
|---|---|---|
| Functioneel beheer | BiSL | De functioneel beheerder |
| Applicatiebeheer | ASL | Voorlopig samen met technisch beheer: de technisch beheerder |
| Technisch beheer | ITIL | De technisch beheerder |

Applicatiebeheer en technisch beheer vatten we voorlopig samen in één rol, omdat GovChat-NL als geheel wordt uitgerold en het applicatiebeheer (workflows laden, migraties draaien, de versie bijwerken) nu vooral op de server gebeurt. Een organisatie die ze wil scheiden, legt het bijwerken van de versie, het laden van workflows en de migraties bij applicatiebeheer, en de servers, netwerk, back-ups en sleutels bij technisch beheer.

| Rol | Doet | Beslist over |
|---|---|---|
| **Ontwikkelaar** | Bouwt functionaliteiten en levert ze aan bij GovChat-NL op GitHub. Zet een nieuwe versie klaar als voorstel in de uitrolrepository van een organisatie. Werkt niet op de systemen van die organisatie. | De technische opzet van een functionaliteit, binnen de [werkregels](../AGENTS.md). |
| **Functioneel beheerder** | Bepaalt welke functionaliteiten aan staan en met welke instellingen. Regelt de toetsen bij FG, CISO en AI-officer, test zelf, en keurt het voorstel goed. Beheert de inhoud in GovChat Admin: teksten, apps, mededelingen, de handleiding. Schakelt de technisch beheerder in als er op het systeem iets nodig is. | Wat er aan staat en hoe het is ingesteld. |
| **Technisch beheerder** | Zorgt voor de servers, de wachtwoorden en sleutels, de verbindingen, back-ups en monitoring. Komt in actie als de functioneel beheerder hem inschakelt, en bij storingen. Keurt een voorstel mee goed als het zijn systeem raakt. | Alles wat op het systeem zelf staat: `.env`, Compose-bestanden, capaciteit. |
| **FG, CISO en AI-officer** | Beoordelen of een functionaliteit gebruikt mag worden. Gebruiken daarvoor de [toetsvragen](toetsvragen.md). | Of een functionaliteit aan mag. |

## Hoe je het uitrolt

GovChat-NL is het product. Elke organisatie rolt het uit vanuit een eigen, kleine **uitrolrepository**. Daarin staat alleen configuratie, geen eigen code:

- van welke versie van GovChat-NL;
- welke functionaliteiten aan staan;
- met welke instellingen.

Een wijziging daarin gaat via een pull request. Zo zet de een klaar en keurt de ander goed, en is achteraf altijd na te gaan wat er draait, sinds wanneer en wie het heeft goedgekeurd.

Wachtwoorden, sleutels en adressen staan **niet** in de uitrolrepository. Die zet de technisch beheerder op het systeem zelf, in `.env`.

Hoe zo'n repository eruitziet, wat erin staat en hoe de technisch beheerder hem op de server toepast, staat in [de uitrolrepository](uitrolrepository.md), met een voorbeeld dat je kunt overnemen.

**Wat er nu is.** De uitrol gebeurt met Docker Compose op een eigen server; zie [bijwerken](bijwerken.md) en [serverspecifieke instellingen](serverspecifieke-instellingen.md). De uitrolrepository is een werkwijze die je vandaag kunt toepassen met de bestaande bestanden. Er is nog geen script dat hem automatisch uitrolt. De werkwijze past ook bij Kubernetes: daar zet je dezelfde instellingen in je manifesten of Helm-waarden, en de geheimen in Kubernetes-secrets.

## Testomgeving en productie

**Nu.** Veel organisaties hebben één systeem, en een wijziging gaat daar meteen live.

**Doel.** Naast productie komt een testomgeving. Dezelfde configuratie uit de uitrolrepository wordt eerst op test uitgerold. De functioneel beheerder test daar, en pas daarna gaat precies dezelfde configuratie naar productie. Alleen `.env` verschilt per omgeving.

Wat al kan: met [instellingen vergelijken](instellingen-vergelijken.md) zie je per onderdeel of de instellingen in GovChat Admin op test en productie gelijk zijn.

## Zo gaat het bij een nieuwe functionaliteit of versie

1. De ontwikkelaar levert de functionaliteit aan op GitHub en zet een voorstel klaar in de uitrolrepository.
2. De functioneel beheerder bepaalt wat er nodig is: welke toetsen, welke instellingen, en wat er op het systeem moet gebeuren. De beschrijving van de functionaliteit in `docs/` en het [wijzigingsoverzicht](../CHANGELOG.md) zeggen dat.
3. De functioneel beheerder regelt de toetsen bij FG, CISO en AI-officer, met de [toetsvragen](toetsvragen.md).
4. Is er op het systeem iets nodig, zoals een sleutel, een verbinding of meer capaciteit? Dan schakelt de functioneel beheerder de technisch beheerder in. Die richt het in en keurt het voorstel mee goed. Raakt een wijziging het systeem niet, dan is zijn goedkeuring niet nodig. Dat leg je vast in de uitrolrepository zelf, met een `CODEOWNERS`-bestand: een wijziging aan de bestanden die het systeem raken, vraagt automatisch om goedkeuring van de technisch beheerder.
5. De functioneel beheerder test (later eerst op de testomgeving) en keurt het voorstel goed.
6. De technisch beheerder rolt de functionaliteit uit volgens [bijwerken](bijwerken.md). Daarna houdt hij de systemen in de lucht: monitoring, storingen en back-ups.

## Versies en wanneer je opnieuw toetst

**De kern** heeft één versienummer met een kalenderschema, `JJ.MM.patch`, en een vaste releasecyclus per kwartaal. Hoe dat werkt, staat in [versies en releases](releases.md). Het [wijzigingsoverzicht](../CHANGELOG.md) zegt per versie wat er is veranderd.

**Een functionaliteit** krijgt, zodra ze een los pakket is, een eigen versienummer volgens [Semantic Versioning](https://semver.org/lang/nl/), `MAJOR.MINOR.PATCH`, en zegt met welke versies van de kern ze werkt. De uitrolrepository zegt dan welke versie van de kern draait, en welke versie van elke functionaliteit.

Het nummer zegt of je opnieuw moet toetsen:

| Wijziging | Voorbeeld | Opnieuw toetsen? |
|---|---|---|
| **PATCH**: een herstelling, geen nieuwe werking | 1.2.3 → 1.2.4 | Nee. Bijwerken zonder nieuwe toets. |
| **MINOR**: er komt iets bij of de werking verandert | 1.2 → 1.3 | Ja. Er kan iets veranderen aan gegevens of risico's. |
| **MAJOR**: grote verandering, de uitrol verandert mee | 1 → 2 | Ja, en volg wat er in `UPGRADE.md` en de [migraties](migraties.md) staat. |

Voor de kern, die een kalenderversie heeft, geldt dezelfde regel via het wijzigingsoverzicht: een patchrelease (`26.12.0` → `26.12.1`) bevat alleen herstellingen. Staat er bij een nieuwe kwartaalrelease iets onder **Nieuw** of **Let op bij bijwerken** dat een functionaliteit raakt die jij gebruikt, of verandert er iets aan waar gegevens heen gaan, dan gaat die functionaliteit opnieuw langs de toets.

**Wat er nu is.** De kern heeft het versienummer in `VERSION` en het wijzigingsoverzicht. Losse versienummers per functionaliteit zijn er nog niet; die komen met de pakketten.

## Zie ook

- [De uitrolrepository](uitrolrepository.md), met een voorbeeld
- [Toetsvragen per functionaliteit](toetsvragen.md)
- [Eisen aan een functionaliteit](../CONTRIBUTING.md#eisen-aan-een-functionaliteit)
- [Versies en releases](releases.md) en [bijwerken](bijwerken.md)
- De [beheerdocumentatie op de website](https://govchat-nl.github.io/docs/beheer/hoe-het-werkt)
