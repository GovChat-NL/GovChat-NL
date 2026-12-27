# Vooruitblik op een nieuwe LibreChat

GovChat-NL draait op een vastgezette versie van LibreChat en haakt op een aantal plekken in
de code van LibreChat in. Bij elke nieuwe LibreChat kan zo'n haak breken. Met de vooruitblik
zie je dat al vóór de release, op de ontwikkelversie van LibreChat, zodat de overstap geen
verrassingen geeft.

De vooruitblik leest alleen broncode. Hij start LibreChat niet en heeft geen Docker, database
of netwerk nodig.

## Draaien

Haal de broncode van LibreChat op en wijs de vooruitblik die map aan:

```sh
git clone --depth 1 --branch dev https://github.com/LibreChat-AI/LibreChat.git /tmp/librechat-dev
make librechat-vooruitblik LIBRECHAT_SRC=/tmp/librechat-dev
```

In plaats van `dev` kun je een tag of een release candidate nemen, bijvoorbeeld
`--branch v0.8.9`. Het onderliggende script is
[`scripts/librechat-upstream-contract.js`](../scripts/librechat-upstream-contract.js); met
`--json` geeft het de uitkomst als JSON en met `--release v0.8.9` kies je zelf met welke
vastgelegde versie de schermaanpassingen worden vergeleken.

De workflow [`librechat-vooruitblik.yml`](../.github/workflows/librechat-vooruitblik.yml)
doet dit elke maandag en op verzoek. De ondersteunde versies moeten volledig passen, anders
faalt de run. De uitkomst voor de `dev`-branch van LibreChat staat in de samenvatting van de
run en geeft hooguit een waarschuwing, want die branch verandert dagelijks.

## Wat er wordt gecontroleerd

| Groep | Wat GovChat-NL daar doet |
|---|---|
| Bestanden in de backend | De preloads herkennen bestanden op hun pad in het image, zoals de configuratie-middleware en de afhandeling van agentverzoeken |
| Exports van de backend | De naam van de assistent, de spraaktaal, het bewaarbeleid en AVG-verzoeken gebruiken functies van LibreChat, zoals `getAppConfig` en `processDeleteRequest` |
| Aanpassingen in backendcode | De meldingen over hulpmiddelen tijdens een antwoord en de bewaking van uploads via Tika passen broncode aan bij het laden |
| Aanpassingen in het scherm | De ingebouwde handleiding en het invoerveld; zie [`overlay/native/README.md`](../overlay/native/README.md) |

Bovenaan staan de versie van LibreChat, de versie van `librechat.yaml` die erbij hoort en het
Node-image waarop LibreChat bouwt.

## De uitkomst lezen

| Uitkomst | Betekenis | Wat je doet |
|---|---|---|
| `ok` | De haak past ongewijzigd | Niets |
| `DRIFT` | Het bestand is veranderd, maar de aanpassing past nog | Bij de overstap een nieuwe vingerafdruk vastleggen in `scripts/patch-manual-native.js` of `scripts/patch-manual-composer.js` |
| `BROKEN` | De haak past niet meer | De aanpassing opnieuw maken voor de nieuwe code, met een test erbij |

Het script eindigt met code 0 als alles past en met 1 als er iets moet gebeuren.

## Wat de vooruitblik niet ziet

Statisch lezen bewijst niet dat alles werkt. Deze onderdelen controleer je bij de overstap
zelf, met de regressiesuite en de [gebruikersronde](gebruikersronde.md):

- de overlay in de browser (appkiezer, rondleiding, opmaak), die op de opbouw van de pagina leunt;
- de Nederlandse vertalingen en de [zichtbaarheid van instellingen](settings-visibility.md), die per versie een eigen lijst hebben;
- `librechat.yaml`, omgevingsvariabelen en wijzigingen in de database;
- inloggen via SSO, de RAG API en het beheerpaneel van LibreChat.

## Voorbereide versies

Is er bij LibreChat al een release-branch, maar nog geen image, dan kan de set
schermaanpassingen alvast klaarstaan. Zo'n voorbereide set staat in `preparedByRelease` in
beide scripts en wordt op de broncode getest, maar is nog niet te bouwen. Zo is
**v0.9.0-rc1** voorbereid. Sinds die release candidate is uitgebracht, hoort hij bij de
ondersteunde versies en is hij als opt-in te gebruiken; zie
[LibreChat v0.9.0-rc1 uitproberen](librechat-v0.9.0-rc1.md). De vooruitblik vergelijkt de
`dev`-branch van LibreChat met die set.

## Als de nieuwe versie uitkomt

1. Draai de vooruitblik op de release candidate en daarna op de definitieve tag.
2. Voeg voor de nieuwe versie een eigen set toe in `scripts/patch-manual-native.js` en
   `scripts/patch-manual-composer.js`, naast de bestaande, of werk de voorbereide set bij.
   Zodra het image er is, verhuist de set naar de ondersteunde versies en krijgt
   `scripts/manual-native.Dockerfile` een stap met de vastgezette digest. De
   standaardversie verandert daarmee nog niet.
3. Los elke `BROKEN` op en leg voor elke `DRIFT` de nieuwe vingerafdruk vast, tot de
   vooruitblik voor die tag volledig groen is.
4. Volg daarna [LibreChat bijwerken](librechat-upgrades.md) voor de controle van het image,
   de regressiesuite en de uitrol.
