# Instellingen van GovChat Admin vergelijken en overzetten

Wat een beheerder in GovChat Admin opslaat (de orkestrator, apps, toolbeschrijvingen, teksten, de handleiding en dergelijke), staat in de datamap van de server en niet in Git. Wil je wat op de ontwikkelserver is getest naar productie brengen, dan moet je weten of die instellingen op beide servers gelijk zijn. Daarvoor is er een export die je kunt vergelijken.

## Wat het doet

Het hulpmiddel leest de bekende instellingenbestanden en maakt per onderdeel een controlegetal (een SHA-256-hash). Zijn de controlegetallen van een onderdeel op twee servers gelijk, dan zijn de instellingen daar gelijk.

Exporteren en vergelijken wijzigen niets. Vóór het berekenen haalt het hulpmiddel weg:

- geheimen, zoals tokens, sleutels en wachtwoorden;
- persoonsgegevens, zoals e-mailadressen en wie iets heeft gewijzigd;
- velden die altijd verschillen, zoals revisienummers en tijdstippen.

Een verschil in een geheim zie je hier dus niet. Gebruik daarvoor de controles op tokens.

De onderdelen **toegang-apps** en **limieten** kunnen namen of e-mailadressen bevatten. Daarvan komt alleen het controlegetal in de export, nooit de inhoud.

| Onderdeel | Wat erin zit |
|---|---|
| `orkestrator` | Instellingen van de orkestrator en de tools |
| `orkestrator-prompt` | De masterprompt |
| `orkestrator-naam` | De naam van de assistent |
| `modelkeuze` | Welke modellen gebruikers kunnen kiezen |
| `uitwijkmodel` | Het [uitwijkmodel](uitwijkmodel.md) per model (werkt na een herstart van het beheerpaneel) |
| `apps` | De apps in het appmenu |
| `toegang-apps` | Wie welke app mag gebruiken (alleen controlegetal) |
| `limieten` | De [limieten per gebruiker en groep](limieten.md) (alleen controlegetal) |
| `office` | Instellingen voor Office-documenten |
| `spraaktaal` | Taal van de spraakherkenning |
| `rondleiding` | De rondleiding |
| `mededelingen` | Mededelingen aan gebruikers |
| `vertaler` | Instellingen van de Vertaler |
| `handleiding` | De handleiding |
| `transcriptie` | Instellingen van Transcriptie |
| `crawler` | Instellingen van de crawler |
| `beleidskompas` | Het gepubliceerde Beleidskompas |
| `bronnen-kennisbank` | Bronnen in de chat |

Per onderdeel zie je ook de status: `opgeslagen` (de beheerder heeft iets opgeslagen), `standaard` (er is niets opgeslagen, de standaard geldt), of `onleesbaar`.

## Gebruiken

Op de ontwikkelserver, een export maken:

```sh
docker compose exec -T govchat-overlay-admin node lib/settings-export.js export > instellingen-dev.json
```

Op productie, vergelijken met die export:

```sh
docker compose exec -T govchat-overlay-admin node lib/settings-export.js vergelijk < instellingen-dev.json
```

Je ziet per onderdeel `gelijk` of `verschilt`, met de status op beide servers. Het commando eindigt met 0 als alles gelijk is en met 1 als er iets verschilt.

Alleen de controlegetallen, zonder inhoud:

```sh
docker compose exec -T govchat-overlay-admin node lib/settings-export.js samenvatting
```

Het exportbestand bevat de opgeschoonde instellingen, zoals prompts en teksten. Behandel het als intern document en zet het niet in een openbare repository.

## Instellingen overzetten

Met `importeer` zet je de instellingen uit een export over naar deze server, bijvoorbeeld van de testserver naar productie. Dat gaat in twee stappen. Eerst zie je wat er verandert; er wordt dan nog niets geschreven:

```sh
docker compose exec -T govchat-overlay-admin node lib/settings-export.js importeer < instellingen-dev.json
```

Je ziet per onderdeel `verandert`, `gelijk`, `overgeslagen`, `kan niet` of `niet over te zetten`, en bij een wijziging welke instellingen veranderen. Onderaan staat een bevestigingscode. Klopt de lijst, voer dan dezelfde opdracht uit met die code:

```sh
docker compose exec -T govchat-overlay-admin node lib/settings-export.js importeer --ja=<code> < instellingen-dev.json
```

Is er tussen de twee stappen iets veranderd op deze server of in de export, dan klopt de code niet meer en gebeurt er niets. Herstart daarna GovChat Admin, zodat alles opnieuw wordt gepubliceerd:

```sh
docker compose restart govchat-overlay-admin
```

### Welke onderdelen

- **Standaard mee:** alle onderdelen behalve de onderdelen hieronder.
- **Standaard uit, omdat ze per server horen te verschillen:** `mededelingen`, `apps` (welke apps aan staan), `functionaliteiten` (welke functionaliteiten aan staan; dat hangt af van de toetsing op deze server, zie [functionaliteiten](functionaliteiten.md)), `crawler` en `bronnen-kennisbank`. Wil je ze toch overzetten, noem dan precies de onderdelen die je wilt, bijvoorbeeld `--onderdelen=orkestrator-prompt,apps`. Dan gaan alleen die mee.
- **Nooit:** `toegang-apps` en `limieten`, omdat de export daarvan alleen een controlegetal bevat; `handleiding` en `beleidskompas`, omdat die een eigen opbouw met versies hebben. Gebruik daarvoor Importeren in GovChat Admin → Handleiding en de import van het Beleidskompas.

Staat een onderdeel op de andere server op de standaard, dan gaat het hier ook terug naar de standaard.

### Geheimen en e-mailadressen blijven van deze server

De export bevat geen geheimen, e-mailadressen, revisies of tijdstippen. Op die plekken houdt de import de waarde van deze server. Het overzicht meldt hoeveel waarden zo zijn behouden. Heeft deze server op zo'n plek geen waarde, dan zet de import dat onderdeel niet over (`kan niet`) en zegt welke instelling ontbreekt. Vul die dan eerst in GovChat Admin in.

### Reservekopie en terugdraaien

Elke import bewaart eerst een reservekopie van alle bestanden die hij wijzigt, in `backups/instellingen/` in de datamap. De import komt in het [wijzigingslogboek](wijzigingslogboek.md), met *Opdrachtregel* als beheerder en de overgezette onderdelen. De reservekopieën bekijken en er een terugzetten:

```sh
docker compose exec -T govchat-overlay-admin node lib/settings-export.js reservekopieen
docker compose exec -T govchat-overlay-admin node lib/settings-export.js terugzetten <naam>
```

Terugzetten maakt zelf eerst ook een reservekopie, zodat je dat weer ongedaan kunt maken. Herstart daarna GovChat Admin. Oude reservekopieën worden niet vanzelf opgeruimd; verwijder ze volgens je eigen bewaartermijn.

## Instellen in het beheerpaneel

Het hulpmiddel heeft geen instellingen. Overzetten kan nu alleen op de opdrachtregel, nog niet met een knop in GovChat Admin.
