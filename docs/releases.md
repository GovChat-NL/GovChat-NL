# Versies en releases

GovChat-NL heeft een versienummer, een wijzigingsoverzicht en releases op GitHub. Zo weet een organisatie welke versie ze draait, wat er sinds de vorige versie is veranderd en of ze nog beveiligingsfixes krijgt. Dit document beschrijft het versieschema, het ritme, waar je de versie ziet en hoe een release wordt gemaakt.

## Het versieschema

Een versie heet `JJ.MM.patch`, zoals bij Ubuntu, bijvoorbeeld `26.12.0`:

- `JJ.MM` is het jaar en de maand waarin de release uitkomt, elk in twee cijfers (`27.03`, niet `27.3`). De eerste versie, `26.12.0`, kwam uit in december 2026.
- `patch` begint bij `0` en telt op bij een tussentijdse release met alleen fixes, bijvoorbeeld `26.12.1` voor een beveiligingsfix.
- Op de ontwikkelbranch `dev` staat `-dev` achter de versie waar naartoe wordt gewerkt, bijvoorbeeld `27.03.0-dev`. Dat is geen release. Komt de release in een andere maand uit dan gepland, dan krijgt hij het nummer van die maand.

De tag op GitHub is de versie met een `v` ervoor: `v26.12.0`. De oudere tag `v2026.10.08` hoort bij een dataset van OpenBesluitvorming en telt niet als productversie.

Waarom een kalenderversie: GovChat-NL bestaat uit veel onderdelen die elk hun eigen versie hebben (LibreChat, n8n, LiteLLM). Een kalenderversie zegt in één oogopslag hoe oud een installatie is, en past bij een vast ritme. Over wat er in een versie verandert, gaat het wijzigingsoverzicht; een sprong in het nummer belooft daar niets over.

## Het ritme

- **Elk kwartaal een release**, in maart, juni, september en december. De release bevat wat op dat moment op `dev` staat en getest is.
- **Tussendoor alleen fixes.** Een beveiligingsfix of een ernstige fout komt als patchrelease (`26.12.1`), zo snel als nodig.
- Wat in welke versie terechtkomt, staat in het [wijzigingsoverzicht](../CHANGELOG.md).

Welke versies beveiligingsfixes krijgen, staat in [SECURITY.md](../SECURITY.md#ondersteunde-versies).

## Waar je de versie ziet

- In het bestand `VERSION` in de hoofdmap van de repository. Dat is de enige plek waar de versie staat.
- In GovChat Admin, onderaan de zijbalk onder **Uitloggen**, en op de pagina **Status** (zie [statuspagina.md](statuspagina.md)). Een ontwikkelversie staat er als `27.03.0-dev (ontwikkelversie)`. Noem de versie als je een storing of fout meldt.

Compose legt `VERSION` uit de checkout op de server alleen-lezen in de container van het beheerpaneel. Na het bijwerken van de repository en het opnieuw aanmaken van de container toont het paneel dus vanzelf de nieuwe versie. Ontbreekt het bestand of staat er iets anders in dan een versie, dan toont het paneel "onbekend".

De versie is geen instelling: hij hoort bij de code die draait. Daarom staat hij niet in `.env` en is hij niet aan te passen in het beheerpaneel.

## Het wijzigingsoverzicht

[`CHANGELOG.md`](../CHANGELOG.md) heeft per versie een sectie, met de nieuwste bovenaan. De lijsten komen uit de onderwerpregels van de commits, die de [Conventional Commits](https://www.conventionalcommits.org/nl/v1.0.0/) volgen (zie [AGENTS.md](../AGENTS.md)):

| Soort commit | Komt onder |
| --- | --- |
| `feat` | Nieuw |
| `fix` | Opgelost |
| `perf` | Sneller |
| `docs` | Documentatie |
| `feat!`, `fix!` of `BREAKING CHANGE` in de tekst | Let op bij bijwerken |
| `chore`, `test`, `ci`, `build`, `refactor` | Alleen geteld, niet los genoemd |
| Een commit die de afspraak niet volgt | Overig |

`make changelog` maakt de sectie **Nog niet uitgebracht** opnieuw uit de commits sinds de vorige release. Een uitgebrachte versie raakt het commando niet aan; die mag je met de hand verbeteren.

Elke release begint met een korte samenvatting in gewone taal, voor functioneel beheerders: wat is er nieuw voor gebruikers, en wat moet een beheerder bij het bijwerken doen. De releaseworkflow weigert een release zonder die samenvatting.

## Een release maken

Een release gaat in vijf stappen. Alleen de derde stap maakt iets wat niet terug te draaien is.

1. **Voorbereiden op `dev`.** Maak een branch vanaf `dev` en draai:

   ```sh
   make release-voorbereiden VERSIE=27.03.0
   ```

   Dat zet `VERSION` op `27.03.0` en maakt van **Nog niet uitgebracht** de sectie `## [27.03.0] - <datum>`. Schrijf bovenaan die sectie de samenvatting in gewone taal en loop de lijsten na. Loop ook het [compliancepakket](compliance/README.md) na en zet daar de regel *Nagelopen voor versie* op `27.03.0`; zonder die regel weigert de release. Open dan een PR naar `dev`.

2. **Naar `main`.** Rol de stand van `dev` uit op de devserver en draai daar de [gebruikersronde](gebruikersronde.md) (`make ronde` met `E2E_BASE_URL`, of de workflow **Gebruikersronde op de devserver**). Zet de uitkomst in de release-PR. Open dan de release-PR van `dev` naar `main`, zoals gewoonlijk. Een release met een mislukte gebruikersronde gaat niet door.

3. **Uitbrengen.** Start op GitHub onder **Actions** de workflow **Release** op `main` en vul ter bevestiging de versie in. De workflow controleert dat:

   - hij vanaf `main` draait;
   - de ingevulde versie gelijk is aan `VERSION`, zonder `-dev`;
   - `CHANGELOG.md` een sectie voor die versie heeft, met een samenvatting;
   - de tag nog niet bestaat;
   - elk image dat CI voor deze commit bouwde, ondertekend is en een herkomstverklaring en SBOM heeft (zie [images uit CI](images-uit-ci.md#handtekening-herkomst-en-sbom)). Is de run van **Build and push Docker images** voor deze commit nog niet klaar, dan stopt de workflow hier; start hem opnieuw als die run klaar is;
   - het compliancepakket is nagelopen voor deze versie.

   Daarna maakt hij de tag `v27.03.0` en een GitHub-release met de sectie uit `CHANGELOG.md` als releasenotes. Bij de release staan `image-digests.json` en per image een SBOM (`sbom-<naam>.cdx.json`). De tweede stap draait in de omgeving `release`; stel onder **Settings → Environments** in dat iemand die stap moet goedkeuren.

4. **Door op `dev`.** Zet na de release de volgende versie klaar en open daarvoor een PR naar `dev`:

   ```sh
   make release-volgende VERSIE=27.06.0
   ```

5. **Releasebericht.** Zet een releasebericht op de [website](https://govchat-nl.github.io/nieuws), in gewone taal voor functioneel beheerders: wat is er nieuw voor medewerkers en wat moet een beheerder doen bij het bijwerken. Gebruik het sjabloon `nieuws/_sjabloon-releasebericht.md` in de [repository van de website](https://github.com/GovChat-NL/GovChat-NL.github.io) en neem de samenvatting uit `CHANGELOG.md` over. Organisaties volgen de berichten via de RSS-feed. Een patchrelease met een beveiligingsfix krijgt ook een bericht.

Een patchrelease gaat hetzelfde, met `VERSIE=27.03.1`. Moet een fix sneller dan via `dev`, maak dan een branch vanaf de tag, breng de fix daar uit en neem hem daarna ook op `dev` op.

## Vastgepinde images

Elk image in de Compose-bestanden staat op een vaste versie, en de images van andere partijen ook op een digest (`naam:versie@sha256:…`). Een bewegend label zoals `latest`, `main` of `main-stable` kan bij een herstart ongemerkt een andere versie ophalen; dat maakt een release niet herhaalbaar. De test `tests/test_image_pins.py` (onderdeel van `make lint` en de kwaliteitschecks) weigert zo'n label.

| Onderdeel | Vastgepind op |
| --- | --- |
| LiteLLM | `ghcr.io/berriai/litellm-database:1.110.4` met digest. LiteLLM raadt `main-stable` niet meer aan en publiceert vaste versies op `ghcr.io` |
| RAG API (profiel `rag`) | `librechat-rag-api-dev-lite:v0.9.2` met digest |
| LibreChat-beheerportaal | `librechat-admin-panel` op commit `fce9596`, dezelfde commit als `docker-compose.admin-panel-build.yml`, met digest |
| pgAdmin (profiel `admin`) | `dpage/pgadmin4:9.20.0` met digest |
| GovChat-bridge | gebouwd uit commit `fb7c17f` van [GovChat-NL/n8n-openai-bridge](https://github.com/GovChat-NL/n8n-openai-bridge), dezelfde commit als de end-to-end tests |

Een nieuwere versie komt er via een gewone PR: pas de versie en de digest aan, en noem het in het wijzigingsoverzicht. Een eigen image of een eigen checkout van de bridge kan nog steeds via `ADMIN_PANEL_IMAGE`, `N8N_OPENAI_BRIDGE_IMAGE` en `N8N_OPENAI_BRIDGE_BUILD_CONTEXT`; laat ze leeg om de vastgepinde versie te gebruiken. De migratie `20261216-vastgepinde-images` maakt de oude standaardwaarden in een bestaande `.env` leeg (zie [migraties.md](migraties.md)).

Images die GovChat-NL zelf bouwt, staan per commit in de registry; zie [Images uit CI](images-uit-ci.md).
