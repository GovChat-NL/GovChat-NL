# Apps in het menu en op het startscherm

Gebruikers openen de apps van GovChat-NL op twee plekken: via het app-menu in de chat en via het startscherm op `/start/`. Beide lezen dezelfde lijst met apps. Dit document legt uit waar die lijst vandaan komt, hoe je haar aanpast en wat er bij een herstart of een nieuwe versie mee gebeurt.

## Waar de lijst staat

De standaardlijst staat in [`overlay/defaults/apps.json`](../overlay/defaults/apps.json). Per app staan daar de naam, het icoon, de beschrijving, het adres en de manier van openen. Onder `landing` staan de titel en ondertitel van het startscherm en de apps die daar als tegel verschijnen, in die volgorde. Staat `landing.enabled` op `false` of is de lijst met tegels leeg, dan gaan gebruikers na het inloggen direct naar de chat.

De adminservice (`govchat-overlay-admin`) publiceert de lijst voor de browser. Zonder die service is er geen app-menu en geen startscherm.

## Aanpassen in GovChat Admin

Open **GovChat Admin → Apps**. Daar pas je namen, beschrijvingen, iconen en de volgorde aan, zet je het app-menu uit of haal je een app weg. Kies **Opslaan**. Gebruikers zien de wijziging nadat ze de pagina opnieuw laden.

De titel, de ondertitel en de tegels van het startscherm kun je nog niet in het beheerpaneel wijzigen. Die volgen `landing` uit de standaardlijst.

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

Er zijn geen omgevingsvariabelen voor deze functie.
