# Zichtbaarheid van instellingen op LibreChat v0.8.9 (opt-in)

Dit document hoort bij de opt-in route naar LibreChat v0.8.9. De standaardstack blijft op
v0.8.8 met de catalogus uit [settings-visibility.md](settings-visibility.md). Alles wat daar staat
over zichtbaarheid, autorisatie en afgedwongen waarden geldt ook hier; dit document beschrijft
alleen wat er op v0.8.9 anders is.

## Release en catalogus

De v0.8.9-catalogus is gemaakt uit de openbare broncode van LibreChat v0.8.9, commit
`d4e85d2205c78413ee27d631d7e3b7313556f21d`. De gecontroleerde identiteit staat in
[`settings-release.v0.8.9.json`](../scripts/settings-release.v0.8.9.json): versie, commit, image
met digest en de SHA-256 van het instellingenregister. De generator
[`build-settings-catalog.v0.8.9.cjs`](../scripts/build-settings-catalog.v0.8.9.cjs) weigert een
andere bron en schrijft dan niets.

De catalogus [`settings-catalog.v0.8.9.json`](../scripts/settings-catalog.v0.8.9.json) bevat 83
instellingen, 65 onderdelen daarbinnen en één vervallen schakelaar. Het volledige overzicht met
alle variabelen staat in [settings-visibility-catalog-v0.8.9.md](settings-visibility-catalog-v0.8.9.md).

## Hoe de v0.8.9-route de catalogus kiest

De overlay [`docker-compose.librechat-v0.8.9.yml`](../docker-compose.librechat-v0.8.9.yml):

- mount de v0.8.9-catalogus naast de bestaande en zet `GOVCHAT_SETTINGS_CATALOG` op dat bestand;
- geeft alleen de variabelen door die v0.8.8 niet kent. De gedeelde variabelen komen zoals altijd
  uit `docker-compose.override.yml`.

Zonder de overlay leest LibreChat de v0.8.8-catalogus, zoals nu. De standaardstack ziet de nieuwe
variabelen dus nooit, en een onbekende `GOVCHAT_SETTINGS_*`-variabele blijft een startfout.

Bestaande instellingen in `.env` blijven gelden. Alle v0.8.8-namen bestaan ook in v0.8.9.

## Wat er anders is dan op v0.8.8

| Onderwerp | v0.8.9 |
| --- | --- |
| Nieuwe instellingen, standaard zichtbaar | `uiScale`, `showLia`, `unseenTabBadge`, `replyNotifications`, `replyNotificationSound`, `analyticsConsent` |
| Nieuwe instellingen, standaard verborgen | `changeEmail`, `passkeys`, `slackWorkspaces`, `channelLinks`, `pullRequestAccount` |
| Nieuwe secties | `general.notifications`, `account.connections` |
| Andere standaard | `codeEnvironments` is standaard verborgen |
| Nieuwe onderdelen, standaard verborgen | Langfuse-promptsynchronisatie: `langfuseConnection.promptSync`, `syncPrompts`, `openPrompts`. Ze blijven verborgen als je `langfuseConnection` zelf zichtbaar maakt. |
| Vervallen | `steerInterruptsByDefault` bestaat niet meer in LibreChat. De variabele wordt nog wel gecontroleerd op `true` of `false`, maar verandert niets, ook niet aan de opvolger. |

De nieuwe zichtbare instellingen houden hun eigen voorwaarden uit LibreChat. Zo verschijnt een
meldingsinstelling alleen als de beheerder die functie in LibreChat aanbiedt.

## Strengere controles in de patch

[`apply-settings-visibility.js`](../scripts/apply-settings-visibility.js) is voor beide releases
hetzelfde script; deze controles gelden dus ook op v0.8.8. Het weigert te starten als de gebouwde client niet precies bij de catalogus past:

- naast de volgorde van de instellingen ook tabblad, sectie en vertaalsleutel van elke instelling;
- precies één toewijzing van de tabbladnamen en precies één afhankelijkheidslijst van de
  instellingencontext. Die lijst krijgt de twee voorkeuren erbij die de zichtbaarheid van
  samengestelde instellingen bepalen, zodat een wijziging direct zichtbaar wordt;
- toestemmingsregels worden alleen op exacte vertaalsleutels herkend (`share` raakt nooit
  `share_public`), en een onderdeel dat vaker dan één keer past, is een fout.

Een fout stopt de start van LibreChat voordat er bestanden of back-ups worden geschreven.

## Controleren

De regressierunner draait de releasebewuste tests een tweede keer in de openbare v0.8.9-image,
met `MANUAL_NATIVE_RELEASE=v0.8.9` en `GOVCHAT_SETTINGS_CATALOG` op de v0.8.9-catalogus. Lokaal
tegen een v0.8.9-broncheckout:

```sh
GOVCHAT_SETTINGS_CATALOG=scripts/settings-catalog.v0.8.9.json node --test tests/settings-visibility.test.js
GOVCHAT_SETTINGS_CATALOG=scripts/settings-catalog.v0.8.9.json GOVCHAT_TEST_LIBRECHAT_ROOT=<LibreChat-v0.8.9> \
  node --test tests/settings-catalog-generator.test.js
```

De generatortest maakt alle v0.8.9-uitvoer opnieuw en vergelijkt die byte voor byte. Een
browsertest van het instellingenvenster op v0.8.9 is daarmee niet gedaan; doe die op een
ontwikkelomgeving vóór productie.

## Later overstappen

Wordt v0.8.9 de standaard, dan worden de v0.8.9-catalogus, -generator en -manifest de gewone
bestanden en vervalt het v0.8.8-paar. Tot die tijd verandert er voor de standaardstack niets.
