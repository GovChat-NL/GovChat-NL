# GovChat-NL Overlay voor Open WebUI

> [!IMPORTANT]
> **Monorepo-integratie:** de GovChat-NL LibreChat deployment bouwt uitsluitend [`admin/`](admin/) uit deze component (`services/admin-overlay/admin`). De servicecode, beheerschermen en API-functies worden gebruikt door de LibreChat-stack. De Open WebUI-gerichte root-level loader/assets/configuratie en [`admin/defaults/`](admin/defaults/) zijn historische/standalone Open WebUI-defaults en worden niet gemount door de LibreChat Compose-service. LibreChat-defaults zijn eigendom van [`../../overlay/defaults/`](../../overlay/defaults/). Gebruik de Open WebUI Compose quickstart hieronder niet om de LibreChat-stack te starten.

> [!WARNING]
> **Status: niet productierijp / niet gegarandeerd werkend.**
> Deze repository wordt gedeeld als **inspiratie en referentie-implementatie** voor leveranciers en mede-overheden.
> Gebruik dit niet als kant-en-klare productieoplossing zonder eigen validatie, security review, hardening en acceptatietesten.

## Doel van publicatie

- Inspiratie bieden voor leveranciersselectie en doorontwikkeling binnen overheidscontext.
- Transparant delen van architectuurkeuzes en implementatie-ideeën.
- Niet bedoeld als “direct deploybaar” standaardproduct.

Een configureerbare overlay die **help-button**, **app launcher** en **admin panel** toevoegt aan een standaard [Open WebUI](https://github.com/open-webui/open-webui) deployment — zonder fork, zonder codewijzigingen.

Ontwikkeld als onderdeel van [GovChat-NL](https://github.com/GovChat-NL/GovChat-NL), het open-source AI-platform met LibreChat als standaard front-end. Zie de [GovChat-NL-documentatie](https://govchat-nl.github.io/) voor actuele informatie.

## Wat zit erin?

| Component | Omschrijving |
|---|---|
| **Help-button** | Floating "?" button rechtsonder met een complete handleiding-modal |
| **App Launcher** | Grid met apps rechtsboven in de navbar (Versimpelaar, externe tools, etc.) |
| **Admin Panel** | Webinterface om handleiding en apps te beheren — zonder herbouw van het Docker image |
| **Versimpelaar** | Ingebouwde tekstvereenvoudiger (B1/B2 taalniveau) via n8n webhook |

## Architectuur

Elke gemeente draait twee containers:

1. **`ghcr.io/open-webui/open-webui:<versie>`** — het officiële Open WebUI image, versie naar keuze
2. **`ghcr.io/.../govchat-overlay-admin:latest`** — publiceert alle overlay-bestanden

Communicatie verloopt via een **shared Docker volume**:

```
┌─────────────────────┐                        ┌──────────────────┐
│   Open WebUI         │  ← shared volume ──   │  govchat-admin   │
│   (officieel image)  │   /app/backend/static  │  (Node.js/Express)│
│                      │                        │                  │
│   Serveert:          │                        │  Publiceert:     │
│   loader.js          │                        │  loader.js       │
│   custom.css         │                        │  custom.css      │
│   help-content.json  │                        │  help-content.json│
│   apps.json          │                        │  apps.json       │
└─────────────────────┘                        └──────────────────┘
                                                       │
                                                ┌──────┴──────┐
                                                │  Beheerder   │
                                                │  :3002       │
                                                │  Admin UI    │
                                                └─────────────┘
```

**Startup-volgorde:**
1. Open WebUI start → kopieert eigen defaults naar STATIC_DIR
2. Admin container start → publiceert overlay-bestanden naar hetzelfde volume (overschrijft defaults)
3. Browsers laden de overlay via `/static/loader.js`

**Er is geen custom Docker image meer nodig.** Gemeentes kiezen zelf hun Open WebUI versie.

## Snel starten

```bash
# Clone de repository
git clone https://github.com/MarjoleinVerP/open-webui-govchat-overlay.git
cd open-webui-govchat-overlay

# Start met docker compose (productie-voorbeeld met alle services)
GOVCHAT_ADMIN_PASSWORD='<lang-uniek-wachtwoord>' docker compose -f docker-compose.govchat.yaml up -d
```

Open daarna:
- **Open WebUI**: http://localhost:3000
- **Admin Panel**: http://localhost:3002

## Bestanden

```
open-webui-help-overlay/
├── loader.js                     # Injecteert help-button, app launcher, versimpelaar
├── custom.css                    # Alle styling (dark mode, responsive)
├── help-content.json             # Standaard handleiding (fallback)
├── apps.json                     # Standaard apps config (fallback)
├── docker-compose.yaml           # Basis compose (ontwikkeling)
├── docker-compose.govchat.yaml   # Productie config (volledig voorbeeld)
└── admin/
    ├── Dockerfile                # Admin panel image (node:20-alpine)
    ├── package.json
    ├── server.js                 # Express server met API + admin UI
    ├── views/
    │   ├── login.html            # Login pagina
    │   ├── dashboard.html        # Overzicht met snelkoppelingen
    │   ├── help-editor.html      # WYSIWYG handleiding-editor
    │   └── apps-editor.html      # Apps configuratie
    └── defaults/
        ├── help-content.json     # Standaard handleiding
        ├── apps.json             # Standaard apps config
        ├── loader.js             # Standaard overlay loader
        └── custom.css            # Standaard overlay styling
```

## Admin Panel

Het admin panel draait als aparte container en biedt:

- **Handleiding bewerken** — WYSIWYG editor met rich text toolbar, emoji picker, secties en subsecties toevoegen/verwijderen
- **Apps configureren** — Apps toevoegen, verwijderen, herschikken met emoji picker en target type (navigate/iframe/blank/versimpelaar)
- **App Launcher aan/uit** — Toggle om de app launcher knop te verbergen
- **Spraak-naar-tekst** — Standaardtaal voor de microfoonknop in de chat (Dashboard). Standaard Nederlands; gaat vóór `GOVCHAT_STT_DEFAULT_LANGUAGE`. Zie [docs/speech-to-text-language.md](../../docs/speech-to-text-language.md)
- **Bronnen in de chat** — Bronnen uit de kennisbank als klikbaar kaartje met leespaneel, en het echte bestand (PDF) in dat paneel (Documenten). Beide standaard ingeschakeld; gaan vóór `DOCUMENT_LIBRARY_SOURCE_LINKS` en `DOCUMENT_LIBRARY_SOURCE_ORIGINALS`. Zie [docs/kennisbank-bronnen-in-chat.md](../../docs/kennisbank-bronnen-in-chat.md).
- **Toegang** — Bepaal per app welke groepen (bijvoorbeeld uit Entra ID) en losse gebruikers hem mogen gebruiken. Standaard mag iedereen die is ingelogd alles. De `GOVCHAT_APP_ACCESS_*`-variabelen zijn de standaard; wat je hier opslaat gaat voor en werkt zonder herstart. Zie [docs/toegang-tot-apps.md](../../docs/toegang-tot-apps.md)
- **Vertaler** — Talen, standaard doeltaal en aanspreekvorm, beschermde woorden, model, limieten en bewaartermijn van de Vertaler-app. Elke instelling heeft een `VERTALER_*`-variabele als standaard; wat je hier opslaat gaat voor en werkt zonder herstart. De pagina toont per instelling waar de waarde vandaan komt. Zie [docs/vertaler.md](../../docs/vertaler.md)
- **Direct publishing** — Wijzigingen worden direct naar Open WebUI gepubliceerd via een shared Docker volume

Beveiligd met een wachtwoord via de `GOVCHAT_ADMIN_PASSWORD` environment variable.

### Aanmelden en sessie

- Er is geen ingebouwd wachtwoord. Is `GOVCHAT_ADMIN_PASSWORD` leeg of een bekende voorbeeldwaarde (zoals `changeme`), dan staat aanmelden uit en meldt het aanmeldscherm dat. Stel een lange, unieke waarde in en herstart het beheerpaneel.
- Na twintig mislukte pogingen binnen een kwartier wacht het aanmeldscherm tot dat kwartier voorbij is. De telling geldt voor het hele paneel, omdat alle beheerders achter de proxy hetzelfde adres kunnen hebben.
- De sessie duurt 24 uur en vervalt bij een herstart. De sessiecookie is alleen voor het paneel zelf (`HttpOnly`, `SameSite=Strict`) en krijgt `Secure` zodra het paneel via HTTPS wordt bezocht.
- Wijzigingen worden alleen geaccepteerd vanaf het beheerpaneel zelf. Een andere website, ook op een verwant domein, kan de browser van een beheerder dus niet namens hem laten opslaan. Laat een proxy vóór het paneel daarom de oorspronkelijke `Host`-header doorgeven.
- Het paneel hoort niet aan internet. De Compose-configuratie bindt de poort aan `127.0.0.1`; gebruik een SSH-tunnel of een beheeringang met eigen authenticatie.

## Features

- Floating "?" help-button rechtsonder
- Modal met sidebar-navigatie en collapsible secties
- App launcher knop rechtsboven in de navbar
- Versimpelaar voor tekstvereenvoudiging (B1/B2)
- Dark mode support (volgt Open WebUI theme)
- Print-functie en fullscreen toggle
- "Niet meer automatisch tonen" checkbox
- `{{APP_NAME}}` placeholder-support
- Configureerbaar via admin panel (geen herbouw nodig)

## Configuratie via environment variables

| Variable | Omschrijving | Voorbeeld |
|---|---|---|
| `GOVCHAT_ADMIN_PASSWORD` | Wachtwoord voor het admin panel (verplicht; leeg of een voorbeeldwaarde zet aanmelden uit) | een lange, unieke waarde |
| `STATIC_DIR` | Open WebUI static directory (belangrijk!) | `/app/backend/static` |
| `CORS_ALLOW_ORIGIN` | Toegestane origin voor API calls | `https://chat.organisatie.nl` |
| `WEBUI_NAME` | Naam van de applicatie | `GovChat` |
| `GOVCHAT_STT_DEFAULT_LANGUAGE` | Standaardtaal spraak-naar-tekst in de chat (leeg = `nl-NL`, `auto` = browser kiest) | `nl-NL` |
| `DOCUMENT_LIBRARY_SOURCE_LINKS` | Klikbare bronnen uit de kennisbank in de chat (leeg = `true`) | `true` |
| `DOCUMENT_LIBRARY_SOURCE_ORIGINALS` | Origineel bestand (echte PDF) tonen in het leespaneel (leeg = `true`) | `true` |
| `GOVCHAT_APP_ACCESS_RULES` | JSON: per app-id de groeps-id's of app-rollen die de app mogen gebruiken (leeg = iedereen) | `{"transcriptie":["00000000-0000-0000-0000-000000000000"]}` |
| `GOVCHAT_APP_ACCESS_USERS` | JSON: per app-id de e-mailadressen van losse gebruikers | `{"transcriptie":["voornaam.achternaam@organisatie.example"]}` |
| `GOVCHAT_APP_ACCESS_CLAIMS` | Claims in het inlogtoken met groepen en rollen (leeg = `groups,roles`) | `groups` |
| `VERTALER_ENABLED` | Vertaler aan of uit (leeg = `true`) | `true` |
| `VERTALER_LANGUAGES` | Talen die gebruikers kunnen kiezen, minstens twee | `nl,en,de,fr` |
| `VERTALER_DEFAULT_TARGET_LANGUAGE` | Doeltaal die klaarstaat (leeg = `en`) | `en` |
| `VERTALER_DEFAULT_TONE` | Aanspreekvorm: `neutraal`, `formeel` of `informeel` | `neutraal` |
| `VERTALER_DEFAULT_PRESERVED_WORDS` | JSON-lijst met woorden die standaard onvertaald blijven | `["Omgevingsloket"]` |
| `VERTALER_MODEL` | LiteLLM-alias van het model dat vertaalt (leeg = `govchat-default`) | `govchat-default` |
| `VERTALER_MAX_CHARS` | Maximale tekstlengte in tekens | `100000` |
| `VERTALER_CHUNK_CHARS` | Grootte van een tekstdeel in tekens | `4000` |
| `VERTALER_MAX_UPLOAD_BYTES` | Maximale bestandsgrootte in bytes | `10485760` |
| `VERTALER_CONCURRENCY` | Vertalingen tegelijk, alle gebruikers samen | `2` |
| `VERTALER_CHUNK_CONCURRENCY` | Tekstdelen tegelijk per vertaling | `4` |
| `VERTALER_TIMEOUT_MS` | Wachttijd per modelaanroep in milliseconden | `120000` |
| `VERTALER_RETENTION_DAYS` | Bewaartermijn van vertalingen in dagen | `30` |
| `VERTALER_HISTORY_LIMIT` | Maximaal aantal bewaarde vertalingen per gebruiker | `50` |
| `VERTALER_LITELLM_URL`, `VERTALER_LITELLM_API_KEY`, `VERTALER_EXTRACTOR_URL` | Alleen via de omgeving; leeg valt terug op `LITELLM_URL`, `LITELLM_API_KEY` en `VERSIMPELAAR_EXTRACTOR_URL` | |

De `VERTALER_*`-instellingen (behalve de laatste rij) zijn ook in het admin panel te wijzigen; het paneel gaat voor. Zie [docs/vertaler.md](../../docs/vertaler.md).

**Let op**: `STATIC_DIR=/app/backend/static` is vereist in de Open WebUI container zodat de overlay-bestanden correct worden geserveerd.

## Updaten naar nieuwe Open WebUI versie

Pas de image tag aan in je `docker-compose.govchat.yaml`:

```yaml
open-webui:
  image: ghcr.io/open-webui/open-webui:v0.9.0   # nieuwe versie
```

Herstart:

```bash
docker compose -f docker-compose.govchat.yaml up -d
```

De overlay-bestanden worden automatisch opnieuw gepubliceerd door de admin container. Er hoeft geen image herbouwd te worden.

---

## GovChat-NL

Dit project is onderdeel van **[GovChat-NL](https://github.com/GovChat-NL/GovChat-NL)** — een initiatief dat AI-chattools toegankelijk en veilig maakt voor de Nederlandse overheid.

### Wat is GovChat-NL?

GovChat-NL is een open-source AI-chatplatform specifiek ontwikkeld voor Nederlandse overheidsorganisaties. Het biedt een veilige, privacy-vriendelijke omgeving waarin ambtenaren kunnen werken met grote taalmodellen (LLMs), zonder dat gevoelige gegevens naar externe partijen gaan.

### Wie werken eraan?

GovChat-NL is een samenwerkingsverband van Nederlandse overheidsorganisaties — gemeenten, provincies en andere publieke instellingen — die samen werken aan veilige en toegankelijke AI-tools.

### Meedoen of interesse?

GovChat-NL is open source en staat open voor deelname van alle Nederlandse overheidsorganisaties.

- **Documentatie**: [govchat-nl.github.io](https://govchat-nl.github.io/)
- **Contact**: Neem contact op via de website voor meer informatie over deelname
- **GitHub**: Bekijk de broncode, dien issues in of draag bij via pull requests
- **Licentie**: Open source — vrij te gebruiken en aan te passen

Of je nu een gemeente, provincie, waterschap of andere overheidsorganisatie bent: je bent welkom om GovChat-NL te gebruiken, te testen en mee te ontwikkelen.
