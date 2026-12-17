# Linkpreviews configureren

Als iemand een link naar GovChat-NL deelt in Teams, WhatsApp, LinkedIn of een
andere app, laat die app een voorbeeld zien: een afbeelding, de naam en een korte
omschrijving. Dat geldt voor elke pagina, ook voor een gedeeld gesprek.

Standaard maakt GovChat-NL die afbeelding zelf, in jullie huisstijl: het actieve
logo, de applicatienaam, de omschrijving en het adres van de chat op een
achtergrond in jullie kleur (1200 × 630 pixels). Gebruik je eigen branding, dan
staat jullie eigen logo erin en is de themakleur uit jullie `site.webmanifest`
de achtergrondkleur. Er staan nooit gesprekken, titels of gebruikersgegevens in.

![Voorbeeldafbeelding met eigen logo, naam en kleur](img/linkvoorbeeld-afbeelding.png)

De titel, omschrijving en afbeelding staan direct in de HTML: crawlers hoeven
geen JavaScript uit te voeren. Een nieuwe LibreChat-build is niet nodig.

## Instellen in het beheerpaneel

In **GovChat Beheer → Overzicht → Gedeelde links** stel je de omschrijving, de
afbeelding (automatisch, een eigen afbeelding of geen) en de achtergrondkleur in.
Ernaast staat een voorbeeld van hoe een gedeelde link eruitziet. Wat je hier
opslaat, gaat voor de serverinstellingen hieronder en werkt direct, zonder
herstart. **Terug naar serverinstellingen** haalt de instellingen uit het
beheerpaneel weg; dan gelden de waarden uit `.env` weer.

![Gedeelde links in het beheerpaneel](img/linkvoorbeeld-beheer.png)

Het beheerpaneel haalt het actieve logo en, bij eigen branding, de themakleur
op bij de chat zelf. De gemaakte afbeelding staat daarna op
`/govchat-overlay/link-preview.png`.

## Variabelen en defaults

Stel de waarden in je lokale, niet-gecommitteerde omgeving in. Het
[env-voorbeeld](../.env.example) bevat de variabelen; [Compose](../docker-compose.yml)
geeft ze door aan de LibreChat-container en aan het beheerpaneel.

| Variabele | Gedrag |
| --- | --- |
| [`APP_TITLE`](../.env.example) | Bestaande applicatienaam; standaard `GovChat-NL`. Gebruikt voor de HTML-titel, Open Graph-sitenaam en -titel, Twitter-titel, de naam op de voorbeeldafbeelding en de alternatieve afbeeldingtekst. Ook de overlaynaam en webappnaam blijven hiervan afgeleid. |
| [`APP_DESCRIPTION`](../.env.example) | Eigen publieke omschrijving. Niet ingesteld, leeg of alleen witruimte: de applicatienaam gevolgd door ` — AI-chatassistent`. Witruimte aan begin/einde wordt verwijderd. Gebruikt voor de gewone HTML-beschrijving, Open Graph, Twitter en de voorbeeldafbeelding. |
| [`APP_IMAGE_URL`](../.env.example) | Optionele absolute HTTP(S)-URL van een eigen previewafbeelding. Ingevuld: deze afbeelding gaat voor de automatische. |
| [`APP_PREVIEW_IMAGE`](../.env.example) | `generated` (standaard): zonder eigen afbeelding maakt GovChat-NL er een. `none`: geen afbeelding, alleen tekst (een kleine Twitter-summarykaart). |
| [`APP_PREVIEW_COLOR`](../.env.example) | Achtergrondkleur van de automatische afbeelding, als `#rrggbb`. Leeg: de themakleur uit de eigen `site.webmanifest` in custom-modus, anders `#154273`. De tekst wordt wit of donker, wat het best leesbaar is. |
| [`PUBLIC_BASE_URL`](../.env.example) | Bestaande publieke applicatie-URL; levert de Open Graph-URL en het adres van de automatische afbeelding. Gebruik de voor gebruikers zichtbare URL, niet een interne containernaam. De wrapper gebruikt de bestaande clientdomeinvariabele als fallback; ontbreken beide, dan worden de Open Graph-URL en de automatische afbeelding weggelaten. |

De metadata wordt in **alle drie brandingmodi** toegepast. De
[brandingmodus](BRANDING.md) bepaalt welk logo op de automatische afbeelding staat.
Lege waarden schakelen de omschrijving niet uit: de generieke default voorkomt
dat crawlers alsnog de oorspronkelijke LibreChat-beschrijving kiezen.

## Zo werkt het

- Bij elke start van de LibreChat-container maakt de metadata-wrapper de
  afbeelding met de beeldbibliotheek die al in de LibreChat-image zit en het
  meegeleverde lettertype Inter (SIL Open Font License). Hij komt op
  `/assets/govchat-link-preview.png`, met een versie in het adres (`?v=…`) zodat
  apps een nieuwe afbeelding ophalen als de huisstijl verandert.
- Lukt het maken niet, dan start de chat gewoon, zonder afbeelding, met een
  waarschuwing in de log.
- De metadata staat in een gemarkeerd blok in de HTML. Zijn er instellingen uit
  het beheerpaneel, dan vervangt de chat dat blok bij elke pagina die hij
  verstuurt. Is dat bestand onleesbaar, dan blijven de waarden uit `.env` staan
  en staat er één melding in de log.

## Configuratievoorbeeld

```dotenv
APP_TITLE='Mijn GovChat'
APP_DESCRIPTION='AI-assistent voor medewerkers van onze organisatie.'
PUBLIC_BASE_URL='https://chat.example.org'
APP_PREVIEW_COLOR='#00695c'
# Alleen als je een eigen, kant-en-klare afbeelding hebt:
# APP_IMAGE_URL='https://cdn.example.org/govchat-preview-v1.png'
```

Laat de afbeeldingsvariabele leeg als je de automatische afbeelding wilt.
De URL wordt niet door de container opgehaald of naar een lokaal bestand gekopieerd:
host de afbeelding zelf op een publiek bereikbare HTTPS-locatie. Een bestand in
de lokale brandingmap is niet automatisch een publieke previewafbeelding.
Gebruik bij voorkeur een PNG of JPEG van ongeveer **1200 × 630 pixels** met een
passende inhoud en beperkte bestandsgrootte; de uiteindelijke weergave blijft
afhankelijk van het platform.

## Validatie en privacy

- URL's moeten absoluut en HTTP(S) zijn. Relatieve paden, andere protocollen,
  credentials, fragments, interne witruimte/controltekens en backslashes worden
  geweigerd. De publieke applicatie-URL mag ook geen queryparameters bevatten.
  De afbeeldings-URL mag wel queryparameters hebben, bijvoorbeeld voor een
  publieke afbeeldingsversie; gebruik geen geheime of tijdelijke toegangstokens.
- Ongeldige URL's stoppen de metadata-wrapper met een foutmelding vóór het
  schrijven van metadata. De applicatie start niet met een half bijgewerkte preview.
- Titel en omschrijving worden HTML-geëscaped. Zet alleen publieke informatie
  in deze variabelen: iedereen die de pagina kan opvragen kan de metadata lezen.
- Geen gesprekstitels, berichten, gebruikersgegevens of parameters uit de
  gedeelde URL worden in de preview opgenomen. De Open Graph-URL verwijst naar
  de ingestelde applicatiebasis, niet naar een specifieke chat.
- Bestaande Open Graph- en Twitter-tags worden vervangen, ook afbeeldings-
  subproperties. Er is één gezaghebbende set deploymentmetadata; oude of dubbele
  LibreChat-waarden blijven niet beschikbaar voor crawlers.
- De wrapper omzeilt geen authenticatie, SSO, firewall of crawlerblokkade. Als
  een platform de applicatie of afbeelding niet kan bereiken, kan het ook geen
  correcte preview ophalen. Maak daarvoor geen privégesprekken of uploads openbaar.

## Activeren en verifiëren

Maak na wijzigingen de LibreChat-container opnieuw aan vanuit de repository:

```sh
docker compose up -d --force-recreate librechat
```

Gebruik je expliciete Compose-bestanden, neem dan ook de
[brandingoverride](../docker-compose.override.yml) en eventuele deploymentoverrides op:

```sh
docker compose -f docker-compose.yml -f docker-compose.override.yml up -d --force-recreate librechat
```

Alleen herstarten na een env-wijziging is niet genoeg: de bestaande container
houdt zijn oude environment. De override is noodzakelijk voor de branding-wrapper.
Controleer daarna de logs en de ruwe HTML, niet alleen de DOM na browser-JavaScript:

```sh
docker compose logs --tail=50 librechat
curl --compressed -A 'WhatsApp/2.0' https://chat.example.org/
curl --compressed -A 'WhatsApp/2.0' https://chat.example.org/share/REPLACE_WITH_PUBLIC_SHARE_ID
```

Controleer titel, beschrijving en de Open Graph-/Twitter-tags. Beide responses
moeten dezelfde publieke branding bevatten, zonder de oorspronkelijke
LibreChat-omschrijving. Een eventuele SSO-redirect moet eerst op infrastructuurniveau
worden beoordeeld. Gecomprimeerde HTML en webmanifestbestanden worden samen met
de gewone bestanden bijgewerkt; Workbox-revisies van gewijzigde bestanden wijzigen mee.

## Oude previews verversen

Chat- en socialmediaplatforms bewaren previews buiten GovChat. Een browserrefresh
of containerherstart wist die externe cache niet. Test eerst een nog niet gedeelde
publieke URL, gebruik waar beschikbaar een platformtool voor opnieuw scrapen
(bijvoorbeeld LinkedIn Post Inspector of Facebook Sharing Debugger), of wacht op
cache-expiratie. WhatsApp en Teams bieden niet altijd een handmatige cache-reset.
Bij een gewijzigde afbeelding helpt een nieuwe publieke bestandsnaam of versie-URL.
De exacte kaartopmaak en verversingstermijn worden door het platform bepaald.

## Tests

De [unit- en regressietests](../tests/branding/link-preview.test.js) controleren
defaults, escaping, afwijkende HTML-opmaak, dubbele/ontbrekende tags, URL-validatie,
manifestcompatibiliteit, herhaalde uitvoering en gecomprimeerde bestanden.
De [tests voor de afbeelding](../tests/branding/link-preview-card.test.js) controleren
het formaat, de leesbare tekstkleur, de instellingen uit het beheerpaneel tijdens
het versturen van een pagina en dat een mislukte afbeelding de start niet tegenhoudt.
De [beheertests](../tests/admin/link-preview.test.js) controleren opslaan,
publiceren, terugzetten, aanmelding en de herkomst van logo en kleur.

```sh
node --test tests/branding/metadata.test.js tests/branding/link-preview.test.js tests/branding/link-preview-card.test.js
sh tests/branding/run-tests.sh
```

De [image-smoketest](../tests/branding/link-preview-image.test.js) gebruikt de echte
HTML en response-handler uit de vastgepinde LibreChat-image, de containerstart-wrapper
en loopback-HTTP voor de hoofdpagina en gedeelde links, met en zonder gzip en voor
alle brandingmodi. Niet-gerelateerde CSP/devtools-functies worden geïsoleerd;
dit is geen volledige deployment- of externe-platformtest. Deze tests worden
automatisch meegenomen door de bestaande publieke regressieworkflow. Buiten de
LibreChat-image wordt alleen de image-smoketest overgeslagen.
