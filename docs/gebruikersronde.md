# Gebruikersronde: GovChat doorklikken zoals een medewerker

De gebruikersronde laat gesimuleerde gebruikers GovChat-NL in een echte browser doorklikken. Ze loggen in, volgen de rondleiding, stellen een vraag vanaf het startscherm en openen elke app. Op elke pagina kijkt de ronde naar wat de gebruiker ziet, niet alleen of de server antwoordt.

Waarom: een statuscode 200 zegt weinig. Een app-locatie die in de proxy ontbreekt, geeft ook 200, met de pagina van LibreChat. Een app kan laden en toch "Je bent niet ingelogd" tonen. Een pagina kan net te hoog zijn of een markering van de rondleiding kan naast de knop staan. Dat ziet alleen wie de pagina bekijkt.

## Wie er doorklikt

| Persona | Scherm | Wat deze gebruiker doet |
|---|---|---|
| Nieuwe medewerker | Laptop (1366 bij 768), licht | Logt in en komt op het startscherm. Volgt de hele rondleiding, beantwoordt de quizvragen, stelt een vraag vanaf het startscherm en opent elke app uit de appkiezer. |
| Ervaren gebruiker | Groot scherm (1920 bij 1080), donker, zijbalk ingeklapt | Volgt de rondleiding vanuit het accountmenu en opent de apps vanaf de tegels op het startscherm. |
| Telefoon | 390 bij 844, aanraakscherm | Komt op het startscherm en opent elke app uit de appkiezer. |

De apps komen uit de appkiezer en het startscherm zelf. Een app die een beheerder toevoegt, wordt dus ook geopend.

## Wat elke stap controleert

- **Echt de app.** De pagina heeft de titel en het hoofdonderdeel van de app, en is niet de pagina van LibreChat.
- **Geen foutmelding in beeld**, zoals "Je bent niet ingelogd", "404", "geen toegang" of "Er ging iets mis".
- **Geen foutstatus** van de eigen server tijdens het laden van een app of het startscherm.
- **Past in het venster.** Een pagina die tot 120 pixels hoger is dan het venster, is verdacht. De ronde maakt het venster dan 200 pixels hoger. Is de pagina nog steeds te hoog, dan rekent de indeling met de vensterhoogte en klopt de som niet (zoals `100vh` plus een melding). Dat is een fout, en het verslag noemt het onderdeel dat uitsteekt. Een pagina met gewoon veel inhoud mag scrollen. Een pagina mag nooit breder zijn dan het venster.
- **De rondleiding.** Bij elke stap staat de markering binnen het venster en op een onderdeel dat de gebruiker echt ziet. Een leeg vlak, of een onderdeel dat doorzichtig of verborgen is, telt niet. Het uitlegvenster mag de markering niet bedekken. De rondleiding moet tot het einde te volgen zijn.
- **Startscherm.** Na het inloggen komt de gebruiker op het startscherm, niet in de chat.
- **De vraag.** De vraag komt in een gesprek terecht en er komt binnen twee minuten een antwoord, zonder foutmelding.

Elke stap levert een schermafbeelding op. Het verslag `gebruikersronde.md` noemt per persona welke stappen geslaagd zijn en verwijst naar de schermafbeeldingen in de map `gebruikersronde/`.

## Wanneer de ronde draait

| Waar | Wanneer | Inloggen |
|---|---|---|
| Wegwerpstack in CI | Bij elke PR naar `dev` of `main` en elke nacht, als stap van de [end-to-end tests](../tests/e2e/README.md) | Inlogformulier, met het nepmodel |
| Devserver | Vóór elke release, en na elke uitrol op de devserver | Entra-testaccount of een opgeslagen sessie |

Op de wegwerpstack vangt de ronde fouten in de code. Op de devserver vangt hij ook fouten in de uitrol en de configuratie, zoals een proxy met een oude configuratie, een oude `apps.json` of inloggen via Entra.

## Tegen de devserver draaien

Je hebt Node 22 en Playwright nodig: `npm ci --prefix tests/e2e` en `npx --prefix tests/e2e playwright install chromium`.

**Met een opgeslagen sessie** (handig op je eigen werkplek, werkt ook met MFA):

```sh
export E2E_BASE_URL=https://<adres van de devserver>
make ronde-inloggen   # er opent een browser; log zelf in
make ronde            # de ronde gebruikt die sessie
```

De sessie staat in `~/.cache/govchat-e2e/sessie.json`, alleen leesbaar voor jou, en blijft geldig zolang LibreChat de sessie geldig houdt (standaard zeven dagen). Het is een inlogsessie: deel het bestand niet en zet het nooit in de repository; `ronde-inloggen` weigert een pad binnen de repository.

**Met een Entra-testaccount** (voor een geplande run):

```sh
E2E_BASE_URL=https://<adres> E2E_LOGIN=entra E2E_ENTRA_EMAIL=<testaccount> E2E_ENTRA_PASSWORD=<wachtwoord> make ronde
```

Gebruik hiervoor een apart testaccount zonder MFA, zonder echte gegevens en met alleen gebruikersrechten. Vraagt het account toch om MFA, dan stopt de ronde met een duidelijke melding.

**Op GitHub** draait de workflow [`gebruikersronde.yml`](../.github/workflows/gebruikersronde.yml) op werkdagen om 05:47 UTC en met de hand. Hij staat uit tot de repositoryvariabele `RONDE_DEV_ENABLED` op `true` staat. Zet in de GitHub-environment `gebruikersronde-dev` de variabele `E2E_BASE_URL` en de secrets `E2E_ENTRA_EMAIL` en `E2E_ENTRA_PASSWORD`, en beperk de environment tot de branch `dev`. De devserver moet dan bereikbaar zijn vanaf een GitHub-runner. Schermafbeeldingen gaan alleen mee als je dat bij het starten aanvinkt, omdat een artefact van een openbare repository door iedereen met een GitHub-account te downloaden is.

## Instellingen

| Variabele | Standaard | Betekenis |
|---|---|---|
| `E2E_BASE_URL` | leeg | Adres van een bestaande omgeving. Leeg: de wegwerpstack. |
| `E2E_LOGIN` | `sessie` als er een opgeslagen sessie is, anders `entra` als `E2E_ENTRA_EMAIL` gezet is, anders `formulier` | Hoe de ronde inlogt. |
| `E2E_STORAGE_STATE` | `~/.cache/govchat-e2e/sessie.json` | Waar de opgeslagen sessie staat. |
| `E2E_USER_EMAIL`, `E2E_USER_PASSWORD` | leeg | Voor inloggen via het formulier op een bestaande omgeving. |
| `E2E_ENTRA_EMAIL`, `E2E_ENTRA_PASSWORD` | leeg | Het Entra-testaccount. |
| `E2E_RONDE_VRAAG` | `Wat kun je allemaal voor me doen?` | De vraag die de nieuwe medewerker stelt. `uit` slaat de vraag over. |
| `E2E_PERSONAS` | alle | Kommalijst om alleen bepaalde persona's te laten doorklikken, zoals `telefoon`. |

Dit zijn instellingen van de testrun, niet van GovChat zelf. Ze staan daarom niet in `.env.example` en niet in het beheerpaneel.

Inloggegevens en het adres van de omgeving worden uit het verslag gefilterd, net als bij de andere [end-to-end tests](../tests/e2e/README.md#geheimhouding).

## Wat de ronde achterlaat

Op een bestaande omgeving stelt de nieuwe medewerker één vraag. Daarvan blijft een gesprek staan bij het testaccount, en het model rekent die vraag af zoals elke andere. De rondleiding wordt als gevolgd opgeslagen. Verder verandert de ronde niets: hij opent apps maar verstuurt in de apps niets.

## Een controle of persona toevoegen

De ronde staat in [`tests/e2e/lib/gebruikersronde.js`](../tests/e2e/lib/gebruikersronde.js). Een nieuwe app met een eigen pagina komt vanzelf mee via de appkiezer. Zet hem ook in `KNOWN_APPS`, met de paginatitel en het onderdeel dat zichtbaar moet zijn, zodat de ronde weet hoe de echte app eruitziet. De metingen hebben een eigen test op verzonnen pagina's: `tests/e2e/gebruikersronde-browser.test.js`.

## Bekende beperkingen

- De ronde vult in de apps niets in en verstuurt er niets. Of een app een goed resultaat geeft, toetsen de unittests en de scenario's van de end-to-end tests.
- Inloggen via Entra wordt alleen op de devserver getest, niet op de wegwerpstack.
