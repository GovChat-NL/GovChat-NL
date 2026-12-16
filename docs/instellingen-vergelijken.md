# Instellingen van GovChat Admin vergelijken tussen servers

Wat een beheerder in GovChat Admin opslaat (de orkestrator, apps, toolbeschrijvingen, teksten, de handleiding en dergelijke), staat in de datamap van de server en niet in Git. Wil je wat op de ontwikkelserver is getest naar productie brengen, dan moet je weten of die instellingen op beide servers gelijk zijn. Daarvoor is er een export die je kunt vergelijken.

## Wat het doet

Het hulpmiddel leest de bekende instellingenbestanden en maakt per onderdeel een controlegetal (een SHA-256-hash). Zijn de controlegetallen van een onderdeel op twee servers gelijk, dan zijn de instellingen daar gelijk.

Het hulpmiddel wijzigt niets. Vóór het berekenen haalt het weg:

- geheimen, zoals tokens, sleutels en wachtwoorden;
- persoonsgegevens, zoals e-mailadressen en wie iets heeft gewijzigd;
- velden die altijd verschillen, zoals revisienummers en tijdstippen.

Een verschil in een geheim zie je hier dus niet. Gebruik daarvoor de controles op tokens.

Het onderdeel **toegang-apps** kan namen of e-mailadressen bevatten. Daarvan komt alleen het controlegetal in de export, nooit de inhoud.

| Onderdeel | Wat erin zit |
|---|---|
| `orkestrator` | Instellingen van de orkestrator en de tools |
| `orkestrator-prompt` | De masterprompt |
| `orkestrator-naam` | De naam van de assistent |
| `modelkeuze` | Welke modellen gebruikers kunnen kiezen |
| `apps` | De apps in het appmenu |
| `toegang-apps` | Wie welke app mag gebruiken (alleen controlegetal) |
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

## Wat het (nog) niet doet

Het hulpmiddel zet geen instellingen over. Verschilt een onderdeel en moet productie de instelling van de ontwikkelserver krijgen, neem die dan over in GovChat Admin op productie, en vergelijk opnieuw. Niet elk verschil is fout: sommige instellingen horen per server te verschillen, zoals mededelingen of welke apps aan staan.

## Instellen in het beheerpaneel

Het hulpmiddel heeft geen instellingen.
