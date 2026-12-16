# Apps in het menu en op het startscherm

Gebruikers openen de apps van GovChat-NL op twee plekken: via het app-menu in de chat en via het startscherm op `/start/`. Beide lezen dezelfde lijst met apps. Dit document legt uit waar die lijst vandaan komt, hoe je haar aanpast en wat er bij een herstart of een nieuwe versie mee gebeurt.

## Waar de lijst staat

De standaardlijst staat in [`overlay/defaults/apps.json`](../overlay/defaults/apps.json). Per app staan daar de naam, het icoon, de beschrijving, het adres en de manier van openen. Onder `landing` staan de titel en ondertitel van het startscherm en de apps die daar als tegel verschijnen, in die volgorde. Staat `landing.enabled` op `false` of is de lijst met tegels leeg, dan gaan gebruikers na het inloggen direct naar de chat.

De adminservice (`govchat-overlay-admin`) publiceert de lijst voor de browser. Zonder die service is er geen app-menu en geen startscherm.

## Aanpassen in GovChat Admin

Open **GovChat Admin → Apps**. Daar pas je namen, beschrijvingen, iconen en de volgorde aan, zet je het app-menu uit of haal je een app weg. Kies **Opslaan**. Gebruikers zien de wijziging nadat ze de pagina opnieuw laden.

## Het startscherm instellen

Op dezelfde pagina staat het blok **Startscherm**. Daar bepaal je:

- of gebruikers na het inloggen het startscherm zien of direct naar de chat gaan;
- de titel en de ondertitel (hooguit 80 en 160 tekens);
- welke apps een tegel krijgen en in welke volgorde. Vink een app aan en verplaats hem met de pijltjes.

Alleen apps die als eigen pagina openen kunnen een tegel zijn. De tekst op een tegel is de naam en de beschrijving van de app. Kies **Opslaan** om de wijziging door te voeren.

Wil je de standaard voor een installatie vastleggen zonder het beheerpaneel, gebruik dan deze variabelen in `.env`. Ze gelden zolang er in het beheerpaneel nog niets is opgeslagen. Daarna wint wat in het beheerpaneel staat.

| Variabele | Betekenis | Standaard |
|---|---|---|
| `GOVCHAT_START_ENABLED` | `true` of `false`: startscherm tonen na het inloggen | leeg (de standaardlijst bepaalt het: aan) |
| `GOVCHAT_START_TITLE` | Titel van het startscherm | leeg (`Welkom bij GovChat-NL`) |
| `GOVCHAT_START_SUBTITLE` | Ondertitel | leeg (`Kies waarmee je wilt werken.`) |

Een andere waarde dan `true` of `false` bij `GOVCHAT_START_ENABLED` wordt genegeerd. Na een wijziging in `.env` moet `govchat-overlay-admin` opnieuw worden aangemaakt (`docker compose up -d govchat-overlay-admin`); alleen herstarten leest `.env` niet opnieuw.

## Wat er bij een herstart gebeurt

- **Je hebt nooit iets opgeslagen.** De adminservice neemt bij elke start de standaardlijst van de geïnstalleerde versie over. Verbeteringen in de standaardlijst komen zo vanzelf mee.
- **Je hebt de lijst opgeslagen.** Jouw lijst blijft bewaard, ook na een herstart of een update. Voegt een nieuwe versie een app toe die bij jouw laatste keer opslaan nog niet bestond, dan komt die er één keer achteraan bij. Een app die je zelf hebt weggehaald, komt niet terug.
- **Je opgeslagen lijst is onleesbaar geworden.** De adminservice valt terug op de standaardlijst.

Bij de start meldt de adminservice in zijn log wat er is gebeurd: `apps.json: defaults` (standaardlijst overgenomen), `kept` (jouw lijst behouden) of `merged` (nieuwe apps toegevoegd aan jouw lijst).

Tot en met de vorige versie overschreef elke herstart de opgeslagen lijst met de standaard. Heb je eerder wijzigingen gemaakt die verdwenen zijn, voer ze dan na deze update opnieuw in en sla ze op.

## Terug naar de standaard

Kies onderaan de pagina **Standaard herstellen** en bevestig. De lijst wordt direct de standaardlijst van de geïnstalleerde versie, en volgt die weer bij elke start totdat je opnieuw opslaat.

## Opslag

| Bestand in de datamap van de adminservice | Inhoud |
|---|---|
| `apps.json` | De lijst die gebruikers zien. Deze wordt ook gepubliceerd voor de browser. |
| `apps-customized.json` | Onthoudt dat de lijst is opgeslagen en welke apps toen bekend waren. Dit bestand wordt niet gepubliceerd. |
