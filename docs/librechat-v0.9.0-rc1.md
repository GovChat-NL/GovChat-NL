# LibreChat v0.9.0-rc1 uitproberen (opt-in)

De standaardstack blijft op de gepinde **v0.8.8**. LibreChat heeft op 24 december 2026 de
release candidate **v0.9.0-rc1** uitgebracht. Met de overlay
[`docker-compose.librechat-v0.9.0-rc1.yml`](../docker-compose.librechat-v0.9.0-rc1.yml) draait
GovChat-NL daarop, zodat je de nieuwe versie op een testserver kunt beoordelen voordat de
definitieve 0.9.0 er is.

```sh
docker compose -f docker-compose.yml -f docker-compose.librechat-v0.9.0-rc1.yml up -d
# terug naar v0.8.8: start opnieuw zonder de overlay
docker compose -f docker-compose.yml up -d
```

Dit is een release candidate. Gebruik de route op een test- of devserver, niet in productie.
Een nieuwere LibreChat kan gegevens opslaan die een oudere versie niet kent. Maak daarom
eerst een [back-up](back-up-en-herstel.md) als je daarna terug wilt naar v0.8.8 of v0.8.9.

## Wat de overlay doet

- LibreChat en de werker `govchat-retention` draaien op het officiële image van v0.9.0-rc1.
  Met `LIBRECHAT_V090RC1_IMAGE` kies je een eigen image, bijvoorbeeld
  `librechat-native-v0.9.0-rc1` uit [de images van CI](images-uit-ci.md), waarin de
  handleiding en de schermaanpassingen van GovChat-NL zijn ingebouwd.
- Projecten werken ook voor chats via de n8n-orkestrator, op dezelfde manier als bij v0.8.9.
  De uitleg en de instellingen (`GOVCHAT_PROJECT_CONTEXT_*`) staan in
  [Projecten in LibreChat v0.8.9](librechat-v0.8.9-projects.md) en gelden hier ongewijzigd.
- Het beheerpaneel, de apps, het startscherm, de bridge en n8n blijven dezelfde als in de
  standaardstack.

## Wat GovChat-NL voor 0.9.0 heeft aangepast

| Onderdeel | Wat er in 0.9.0 verandert | Wat GovChat-NL doet |
|---|---|---|
| Gedeelde projecten | Een project kan met collega's worden gedeeld. Bestanden in zo'n project kunnen van een ander zijn dan degene die de vraag stelt. | De projectcontext voor de orkestrator gebruikt de toegangscontrole van LibreChat zelf. Wie het project mag lezen, krijgt de instructies en de bestanden mee; wie dat niet (meer) mag, krijgt niets. Delen staat standaard uit en zet je aan met `interface.projects.share` in `librechat.yaml`. |
| Prullenbak voor bestanden | Een bestand dat een gebruiker verwijdert, blijft standaard 30 dagen in de prullenbak (`fileTrashRetentionDays` in `librechat.yaml`). | Een bestand in de prullenbak gaat niet meer mee als projectcontext. Het [bewaarbeleid](retention-policy.md) en een [AVG-verzoek](avg-verzoeken.md) verwijderen ook bestanden in de prullenbak. |
| Foutkaart in de chat | De kaart voor een mislukt antwoord is verhuisd naar een ander pakket van LibreChat. | De verwijzing naar de handleiding op die kaart is daarop aangepast. |
| Vraagveld op het startscherm | Een vraag die via het adres binnenkomt, wordt standaard niet meer automatisch verstuurd. | `interface.autoSubmitFromUrl: true` staat nu uitdrukkelijk in `librechat.yaml`, zodat het vraagveld blijft werken. Gebruik je een eigen `librechat.yaml`, neem die regel dan over. |
| Achter de proxy | `TRUST_PROXY` staat standaard op 0. Zonder de juiste waarde tellen snelheidslimieten en blokkades voor alle gebruikers samen. | `docker-compose.yml` zet `TRUST_PROXY` al op 1; daar hoeft niets voor te gebeuren. |

## Nieuwe functies van 0.9.0 en de orkestrator

Bij GovChat-NL lopen chats via de n8n-orkestrator. Functies die bij het scherm en de opslag
van LibreChat horen, werken daarmee gewoon. Functies die LibreChat zelf uitvoert met een
eigen agent, werken alleen als je in LibreChat een agent met een eigen model inricht; de
orkestrator voert ze niet uit.

| Functie | Werkt met de orkestrator | Toelichting |
|---|---|---|
| Projecten, ook gedeeld | Ja | Instructies en bestanden gaan mee naar n8n. Delen staat standaard uit. |
| Prullenbak voor bestanden | Ja | Zie de tabel hierboven. |
| Zijchat en de kolom met lopend werk | Ja, het scherm | De kolom toont subagents en achtergrondtaken van LibreChat-agents; bij de orkestrator blijft hij leeg. |
| Gesprekken importeren en pictogrammen bij gesprekken | Ja | Hoort bij het scherm van LibreChat. |
| Handsfree spreken | Alleen met spraak ingericht | Hangt af van de spraakinstellingen in `librechat.yaml`, niet van de orkestrator. |
| Inzichten voor beheerders | Ja | Staat in 0.9.0 standaard aan voor beheerders (`interface.insights`). Gebruiksstatistieken per onderdeel (`interface.usageStats`) staan standaard uit. |
| Automatiseringen en geplande taken | Nee | Draaien op een LibreChat-agent. In GovChat-NL zijn geplande taken een zaak van n8n. |
| Slack en andere kanalen | Nee | Koppelen een LibreChat-agent aan een kanaal. Standaard niet ingericht. |
| Agents voor andere systemen (A2A) | Nee | Standaard uit (`endpoints.agents.remoteApi.a2a`). |
| Marktplaats, vaardigheden uit GitHub, bibliotheek met artefacten | Nee | Horen bij LibreChat-agents; marktplaats en bibliotheek staan standaard uit. |
| MCP-servers en acties | Nee | Tools van de orkestrator voeg je toe in n8n, zie [een tool toevoegen](tool-toevoegen.md). |

De Assistants-API van OpenAI en Azure is uit LibreChat verwijderd. GovChat-NL gebruikte die
niet.

## Als je zelf instellingen van LibreChat hebt toegevoegd

De `librechat.yaml` uit deze repository werkt ongewijzigd op v0.9.0-rc1. Heb je er zelf
onderdelen aan toegevoegd, loop dan de [wijzigingen van LibreChat](https://www.librechat.ai/changelog/v0.9.0-rc1)
na. De punten die een overheidsinstallatie het vaakst raken:

- **Interne adressen.** Een MCP-server of actie op een intern adres heeft een regel
  `host:poort` nodig onder `mcpSettings.allowedAddresses` of `actions.allowedAddresses`. Een
  modelendpoint dat je via het beheerscherm van LibreChat hebt opgeslagen en dat naar een
  intern adres wijst, heeft een regel onder `endpoints.allowedAddresses` nodig. Endpoints die
  in `librechat.yaml` zelf staan, zoals de bridge van GovChat-NL, vallen daar niet onder.
- **Rollen uit Entra ID.** Lees je rollen uit het toegangstoken en is de `aud` daarvan niet
  de client-ID, zet dan `OPENID_ROLE_TOKEN_AUDIENCE`. GovChat-NL leest rollen standaard uit
  het ID-token; daar verandert niets.
- **Alle servers tegelijk.** Draai je meerdere LibreChat-servers op één database, stop dan
  alle oude servers voordat de nieuwe verkeer krijgt.
- **MongoDB.** Minimaal versie 4.4. De stack van GovChat-NL gebruikt 8.0.

## Zichtbaarheid van instellingen

Het instellingenscherm van LibreChat is in 0.9.0 anders ingedeeld. De overlay gebruikt daarom
een eigen, voor v0.9.0-rc1 nagekeken catalogus; de [volledige lijst](settings-visibility-catalog-v0.9.0-rc1.md)
(Engels) noemt elke schakelaar. De werking is dezelfde als in
[Zichtbaarheid van instellingen](settings-visibility.md), en je kunt de overlay combineren met
`docker-compose.override.yml`.

- **Nieuw en standaard verborgen:** het tabblad *Integraties* (vervangt Langfuse en de
  koppelingen met Slack, kanalen en pull requests), de lijst met opgeslagen herinneringen
  (het geheugen staat in GovChat-NL uit) en het wijzigen van de weergavenaam (die komt uit de
  directory).
- **Nieuw en standaard zichtbaar:** voorkeuren voor de zijbalk, de plaats van meldingen, het
  meelezen met een antwoord, gearchiveerde gesprekken en handsfree spreken.
- **Vervallen schakelaars:** instellingen die LibreChat heeft verwijderd of verplaatst, zoals
  het tabblad Langfuse. Staat zo'n schakelaar nog in je `.env`, dan start LibreChat gewoon; de
  waarde wordt gecontroleerd en heeft geen effect meer.

## Wat nog niet werkt op deze route

- **Helm-chart.** De chart volgt de standaardversie; deze route is er alleen voor Docker
  Compose.

## Controleren

```sh
COMPOSE="docker compose -f docker-compose.yml -f docker-compose.librechat-v0.9.0-rc1.yml" scripts/check-project-context.sh
```

Draai daarna de [gebruikersronde](gebruikersronde.md) tegen de testserver. In CI draait de
hele keten met het nepmodel ook op deze versie (`E2E_LIBRECHAT=v0.9.0-rc1`), naast de
standaardversie en v0.8.9, en de [vooruitblik](librechat-vooruitblik.md) leest wekelijks de
broncode van v0.9.0-rc1 en van de `dev`-branch van LibreChat.

## Naar de definitieve 0.9.0

Komt de definitieve 0.9.0 uit, dan krijgt die een eigen set schermaanpassingen en een eigen
overlay, volgens [LibreChat bijwerken](librechat-upgrades.md). Pas daarna wordt beslist of de
standaardversie meegaat.
