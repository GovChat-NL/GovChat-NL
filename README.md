<p align="center">
  <a href="https://govchat-nl.github.io/">
    <img src="https://govchat-nl.github.io/img/banner.png" alt="GovChat-NL — AI voor de Nederlandse overheid" width="100%" />
  </a>
</p>

GovChat-NL is een open platform waarmee Nederlandse overheidsorganisaties AI-toepassingen zelf beheren en gebruiken. Medewerkers chatten met een assistent die hulpmiddelen en bronnen kan gebruiken, en openen aparte apps voor een afgebakende taak. De webomgeving is gebaseerd op LibreChat. Workflows en agents draaien in n8n, en LiteLLM verbindt de toepassing met de taalmodellen die de organisatie kiest.

> **Status.** GovChat-NL is een referentie-implementatie. Je richt zelf de beveiliging, de back-ups, de toegang en de afspraken met de modelaanbieder in voordat je het in productie neemt. Zie [Voordat je in productie gaat](#voordat-je-in-productie-gaat).

- **Website en uitleg voor gebruikers en beslissers:** [govchat-nl.github.io](https://govchat-nl.github.io/)
- **Alle documentatie in deze repository:** [docs/README.md](docs/README.md)
- **Bijdragen:** [werkregels](AGENTS.md) en [agents en workflows](agents/CONTRIBUTING.md)

## Wat kan het?

### In de chat

- **Chatten met een assistent** die tijdens het gesprek hulpmiddelen gebruikt. De gebruiker ziet elk hulpmiddel starten en klaar zijn. Zie [live aanroepen van hulpmiddelen](docs/live-tool-calling.md).
- **Een model kiezen**: Luna, Terra of Sol, elk een taalmodel achter dezelfde assistent. Zie [modelkeuze](docs/orchestrator-model-choice.md).
- **Grafieken en kerncijfers** laten tekenen, zonder externe dienst en zonder dat er code van het model wordt uitgevoerd. Zie [grafieken in de chat](docs/grafieken-in-de-chat.md).
- **Procesdiagrammen en beslisbomen** laten tekenen. Zie [procesdiagrammen in de chat](docs/procesdiagrammen-in-de-chat.md).
- **Word, PowerPoint en Excel** laten maken, met sjablonen in de eigen huisstijl. Zie [Office-documenten laten maken](docs/office-documenten.md).
- **Documenten als bijlage**: de tekst wordt binnen de eigen omgeving uitgelezen. Zie [documenten in de chat](docs/chat-document-context.md).
- **Kleine hulpmiddelen**: rekenmachine, nieuws, feestdagen en rekenen met datum en tijd. Zie [hulpmiddelen van de assistent](docs/orchestrator-utility-tools.md).
- **Dicteren** met de microfoonknop, standaard in het Nederlands. Zie [spraak-naar-tekst](docs/speech-to-text-language.md).

### Apps

Na het inloggen komt de gebruiker op een startscherm, met een tegel voor de chat en voor elke app.

- **Versimpelaar**: herschrijft een tekst naar B1 of B2 en laat bron en resultaat naast elkaar zien. Zie [docs/versimpelaar.md](docs/versimpelaar.md).
- **Vertaler**: vertaalt tekst en documenten, met controle op getallen en beschermde woorden. Zie [docs/vertaler.md](docs/vertaler.md).
- **Transcriptie**: neemt een vergadering op, schrijft die uit en maakt notulen, een actielijst of een samenvatting. Zie [docs/transcriptie.md](docs/transcriptie.md).
- **Beleidskompas**: ondersteunt een beleidsafweging in vier stappen (SiS 4.0). Stap 1 is uitgewerkt, de andere stappen zijn in ontwikkeling.
- **Afbeeldingen maken**: optioneel in te schakelen.

### Bronnen en koppelingen

- **Kennisbank**: een centrale documentbibliotheek die de beheerder vult. Ze staat standaard uit. Bronnen staan als klikbaar kaartje in de chat en openen in een leespaneel. Zie de [beheerhandleiding](docs/document-library.md), de [gebruikershandleiding](docs/document-library-user-guide.md) en [klikbare bronnen](docs/kennisbank-bronnen-in-chat.md).
- **OpenBesluitvorming**: raads- en Statenstukken doorzoeken, met een aparte dienst voor tellingen. Zie [ingest](docs/openbesluitvorming-ingestion.md) en [statistieken](docs/openbesluitvorming-statistics-integration.md).
- **TOPdesk**: kennisitems indexeren en bevragen, met een controle op toegang. Zie [TOPdesk-kennisitems](docs/topdesk-knowledge-items.md) en [bedrijfsautorisatie](docs/topdesk-company-graph-security.md).

### Beheer

Bijna elke instelling heeft een omgevingsvariabele als standaard en is daarnaast aan te passen in het beheerpaneel **GovChat Admin**. De volgorde is: eerst GovChat Admin, dan de omgevingsvariabele, dan de standaard van GovChat-NL.

- **De assistent**: [naam in de chat](docs/orchestrator-display-name.md), [masterprompt](docs/orchestrator-prompt-management.md), [modelkeuze](docs/orchestrator-model-choice.md) en [beschrijvingen van hulpmiddelen](docs/tool-description-overrides.md).
- **Huisstijl en teksten**: [branding](docs/BRANDING.md), [linkpreviews](docs/LINK_PREVIEWS.md), de [waarschuwing onder de chatinvoer](docs/chat-disclaimer.md), de [handleiding voor gebruikers](docs/configurable-manual.md) en de [Nederlandse vertalingen](docs/TRANSLATIONS.md).
- **Wat gebruikers zien**: [zichtbaarheid van instellingen](docs/settings-visibility.md).
- **Bewaartermijnen**: [bewaarbeleid](docs/retention-policy.md).

## Verbonden systemen

| Systeem | Rol binnen GovChat-NL |
| --- | --- |
| [LibreChat](https://www.librechat.ai/) | Webomgeving voor gesprekken, bestanden en agents. |
| [GovChat-bridge voor n8n](https://github.com/GovChat-NL/n8n-openai-bridge) | Verbindt LibreChat via een OpenAI-compatibele koppeling met n8n en geeft gebeurtenissen van hulpmiddelen terug voor de live kaarten. |
| [n8n](https://n8n.io/) | Voert agenten, hulpmiddelen en andere workflows uit. De meegeleverde workflows worden bij het starten ingeladen. |
| [LiteLLM](https://github.com/BerriAI/litellm) | Verbindt GovChat-NL en n8n met de gekozen taalmodellen. |
| [OpenBesluitvorming](https://github.com/ontola/openbesluitvorming) · [website](https://openbesluitvorming.nl/) | Openbare besluitvormingsinformatie; GovChat-workflows kunnen hierop aansluiten. |
| [TOPdesk](https://www.topdesk.com/) | Optionele bron voor kennisitems. |
| Microsoft Entra ID | Optionele SSO-koppeling; vereist inrichting voor de eigen organisatie. |

Welke containers er draaien en waarvoor, staat in het [containeroverzicht](docs/services.md).

## Snel starten

Je hebt een Linux-server of werkstation nodig met Docker Engine en de Compose-plugin, `git`, `make` en internettoegang. Bij de eerste start bouwt Compose een paar images zelf; dat duurt enkele minuten.

1. **Haal de GovChat-bridge op** naast deze repository:

   ```sh
   git clone --depth 1 --branch main https://github.com/GovChat-NL/n8n-openai-bridge.git ../n8n-openai-bridge-main
   ```

2. **Maak de datamap aan.** De standaardplek is `/opt/librechat`; een andere plek stel je in met `GOVCHAT_DATA_ROOT`.

   ```sh
   sudo mkdir -p /opt/librechat/{data/mongodb,data/meilisearch,data/redis,data/litellm-postgres,uploads,logs/n8n,images,overlay/data,overlay/publish}
   ```

   Met het optionele profiel `rag` komt daar `data/pgvector` bij. De gegevens van n8n en Qdrant staan in Docker-volumes en niet in deze map.

3. **Maak een `.env`** met `make env` (kopieert [`.env.example`](.env.example); een bestaande `.env` blijft staan) en vul de waarden hieronder in. Deel of commit dit bestand nooit.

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

   Bewaar `N8N_ENCRYPTION_KEY` en `CREDS_KEY` op een veilige plek: zonder die sleutels zijn opgeslagen inloggegevens na een herstel niet meer te lezen.

4. **Regel hoe de eerste gebruiker inlogt.** Standaard staan registreren en inloggen met e-mail en wachtwoord uit. Zonder SSO kan dan niemand inloggen. Kies één van deze twee:

   - **Lokaal uitproberen:** zet `DEV_SEED_ADMIN_ENABLED='true'` en kies een eigen `DEV_SEED_ADMIN_EMAIL` en `DEV_SEED_ADMIN_PASSWORD`. Bij het starten wordt die gebruiker aangemaakt. Zolang deze instelling aan staat, kan iedereen die de chat bereikt een account registreren. Gebruik dit dus niet in productie.
   - **Met de accounts van de organisatie:** richt SSO in met Microsoft Entra ID en vul `ENTRA_TENANT_ID`, `OPENID_CLIENT_ID`, `OPENID_CLIENT_SECRET` en `OPENID_SESSION_SECRET` in. Zie [SSO-configuratie](https://govchat-nl.github.io/docs/handleidingen/sso-configuratie) en [deploymentconfiguratie](docs/deployment-configuration.md).

5. **Controleer de configuratie en start.** Het profiel `admin-overlay` start GovChat Admin mee. Daarop draaien ook de apps (Versimpelaar, Vertaler en Transcriptie) en een deel van de hulpmiddelen van de assistent.

   ```sh
   docker compose --env-file .env config --quiet
   docker compose --env-file .env --profile admin-overlay up -d
   ```

   Het eerste commando controleert alleen of de Compose-bestanden geldig zijn. Het merkt niet of een geheim leeg is; loop de tabel uit stap 3 dus zelf na.

   Zonder `--profile admin-overlay` starten de chat, n8n, LiteLLM en het beheerpaneel van LibreChat wel, maar GovChat Admin niet. Dan werken de apps niet, en ook niet de hulpmiddelen die via GovChat Admin lopen, zoals grafieken, diagrammen en Office-documenten. `make up` start zonder dit profiel.

6. **Open de chat** op het adres uit `PUBLIC_BASE_URL` (standaard `http://localhost:3080`; de poort stel je in met `LC_PORT`).

De [`Makefile`](Makefile) bundelt de gebruikelijke commando's; `make help` toont ze allemaal.

### Waar log je in als beheerder?

| Ingang | Standaardadres | Waarvoor |
| --- | --- | --- |
| GovChat Admin | `http://127.0.0.1:3002` (`GOVCHAT_OVERLAY_ADMIN_PORT`) | De assistent, de apps, de kennisbank en de bewaartermijnen. Inloggen met alleen het wachtwoord uit `GOVCHAT_ADMIN_PASSWORD`. Draait alleen met het profiel `admin-overlay`. |
| Beheerpaneel van LibreChat | `http://127.0.0.1:3100` (`ADMIN_PANEL_PORT`) | Gebruikers en instellingen van LibreChat zelf. Inloggen met een LibreChat-account met beheerrechten; de eerste gebruiker die wordt aangemaakt krijgt die. |
| LiteLLM | `http://127.0.0.1:4000` (`LITELLM_PORT`) | Modellen, sleutels en verbruik. Inloggen met `LITELLM_UI_USERNAME` en `LITELLM_UI_PASSWORD`. |
| n8n | standaard geen adres; met het optionele [`docker-compose.management.yml`](docker-compose.management.yml) op `http://127.0.0.1:5678` (`N8N_MANAGEMENT_PORT`) | Workflows en agents bekijken en aanpassen. Inloggen met `N8N_OWNER_EMAIL` en `N8N_OWNER_PASSWORD`. |

De beheeringangen luisteren alleen op de server zelf (`127.0.0.1`). Bereik ze via een SSH-tunnel, of zet er een reverse proxy met eigen authenticatie voor. Zie [deploymentconfiguratie](docs/deployment-configuration.md).

## Voordat je in productie gaat

- **HTTPS en toegang.** Zet een reverse proxy met TLS voor de chat en publiceer databases, n8n en LiteLLM niet op het internet. Zie [deploymentconfiguratie](docs/deployment-configuration.md) en [nginx-beveiliging](docs/nginx-security.md).
- **Aanmelden.** Gebruik SSO en zet de testgebruiker uit (`DEV_SEED_ADMIN_ENABLED='false'`).
- **Back-ups.** Maak back-ups van de datamap (`GOVCHAT_DATA_ROOT`), van de Docker-volumes `n8n-postgres-data`, `n8n-data`, `qdrant-storage` en `openbesluitvorming-ingest-state`, en van `.env` met daarin `N8N_ENCRYPTION_KEY` en `CREDS_KEY`. Test of je ze kunt terugzetten.
- **Bewaartermijnen en privacy.** Stel het [bewaarbeleid](docs/retention-policy.md) in en leg met de modelaanbieder vast wat die bewaart en logt.
- **Bijwerken.** Lees [LibreChat bijwerken](docs/librechat-upgrades.md) en de [uitrolnotities](UPGRADE.md) voordat je een nieuwe versie uitrolt.
- **Aanpassen zonder de broncode te wijzigen.** Hostnamen, bindadres, datamap, netwerk, SSO en beheerpaden zijn instelbaar. Zie [deploymentconfiguratie](docs/deployment-configuration.md).

Een kwetsbaarheid meld je volgens [SECURITY.md](SECURITY.md), niet in een openbaar issue.

## Documentatie en bijdragen

- [Overzicht van alle documentatie](docs/README.md), ingedeeld per lezer en onderwerp
- [Website](https://govchat-nl.github.io/), met de [architectuur](https://govchat-nl.github.io/docs/architectuur/librechat), de [omgevingsvariabelen](https://govchat-nl.github.io/docs/handleidingen/librechat-omgevingsvariabelen) en de [snelle start](https://govchat-nl.github.io/docs/handleidingen/librechat-pre-release)
- [Werkregels voor bijdragers en AI-assistenten](AGENTS.md)
- [Bijdragen aan agents en workflows](agents/CONTRIBUTING.md)
- [Kwaliteit en beveiliging van de repository](docs/kwaliteit-en-beveiliging.md)
- [LibreChat-overrides](docs/OVERRIDES.md)
- [Bridge voor n8n](https://github.com/GovChat-NL/n8n-openai-bridge)

De oude OpenWebUI-installatie staat in [GovChat-NL-legacy](https://github.com/GovChat-NL/GovChat-NL-legacy). Gesprekken, accounts en configuratie uit die installatie worden niet automatisch naar LibreChat overgezet.

## Licentie

GovChat-NL is beschikbaar onder de [European Union Public Licence v. 1.2](LICENSE) (EUPL-1.2).
Onderdelen van derden, zoals LibreChat en n8n, houden hun eigen licentie.
