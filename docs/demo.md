# Demo zonder sleutels

Wil je GovChat-NL eerst zien werken voordat je een echte installatie inricht? Met `make demo` draait de chat binnen tien minuten op je eigen laptop. Je hebt geen modelaanbieder, geen sleutels, geen `.env` en geen eigen gegevens nodig. Alleen Docker.

**Niet voor productie.** De demo heeft één verzonnen gebruiker en een nepmodel dat vaste voorbeeldantwoorden geeft. Voer er geen echte gegevens in. Een echte, veilige installatie begint bij [Snel starten](../README.md#snel-starten).

## Wat heb je nodig?

- Docker Desktop, of Docker Engine met de Compose-plugin (versie 2.20 of nieuwer);
- `git` en `make`;
- internet om de images op te halen (ongeveer 3 GB, alleen de eerste keer);
- vrije poorten 3080, 4000 en 27017 op je laptop.

## Starten

```sh
git clone https://github.com/govchat-nl/govchat-nl.git
cd govchat-nl
make demo
```

De eerste keer haalt Docker de images op; dat duurt een paar minuten. Daarna toont `make demo` het adres, het e-mailadres en het wachtwoord:

```text
De demo van GovChat-NL draait.

  Open:        http://localhost:3080
  E-mail:      demo@example.test
  Wachtwoord:  Demo-…
```

Open het adres, log in en stel een vraag. Probeer bijvoorbeeld:

- "Vat dit memo samen"
- "Schrijf een brief aan een inwoner"
- "Maak deze tekst eenvoudiger"
- "Geef een tabel met cijfers"
- "Hoe gaat GovChat-NL om met privacy?"
- "Hoe installeer ik het echt?"

## Stoppen en opruimen

| Opdracht | Wat het doet |
| --- | --- |
| `make demo` | Start de demo, of start hem opnieuw na `make demo-stop` |
| `make demo-stop` | Stopt de demo. Het account en je gesprekken blijven bewaard |
| `make demo-wissen` | Stopt de demo en verwijdert alles: gesprekken, het account, de geheimen en de volumes |

## Wat draait er?

De demo is de [kern](kern-en-profielen.md) zonder profielen, plus een nepmodel:

| Onderdeel | In de demo |
| --- | --- |
| LibreChat, de proxy, MongoDB, Redis, Meilisearch, `govchat-retention` | Zoals in de kern |
| LiteLLM | Zoals in de kern, maar de modellen Luna, Terra en Sol wijzen naar het nepmodel ([`demo/litellm.demo.yaml`](../demo/litellm.demo.yaml)) |
| Nepmodel (`demo-model`) | Geeft vaste voorbeeldantwoorden op een paar woorden in je vraag ([`demo/model/server.js`](../demo/model/server.js)). Het denkt niet na, bewaart niets en praat met niets buiten de demo |
| n8n, de bridge, de apps, het beheerpaneel | Draaien niet |

Je ziet op drie plekken dat het een demo is: de titel heet *GovChat-NL demo*, onder de chat staat een melding, en elk antwoord eindigt met de zin dat er geen echt taalmodel draait.

De orkestrator, de apps (zoals de Versimpelaar en Anonimiseren) en het beheerpaneel zitten niet in de demo. Die hebben een echt taalmodel nodig om iets zinnigs te laten zien. Schermafbeeldingen ervan staan op de [website](https://govchat-nl.github.io/docs/functies/zo-ziet-het-eruit).

## Veiligheid

- De chat luistert alleen op je eigen laptop (`127.0.0.1`). Collega's op hetzelfde netwerk kunnen er niet bij.
- `make demo` maakt bij de eerste start eigen willekeurige geheimen en een eigen wachtwoord. Die staan in een map buiten de repository, alleen leesbaar voor jou. Je `.env` wordt niet gelezen of gewijzigd.
- Registreren met e-mail staat aan, zodat het demo-account kan worden aangemaakt. Omdat de chat alleen lokaal bereikbaar is, kan alleen jij dat gebruiken.
- De demo deelt niets met een echte installatie. Draait er al een GovChat-installatie op dezelfde computer, dan weigert de demo te starten, omdat de containernamen hetzelfde zijn.

## Instellingen

Deze instellingen gelden alleen voor de demo. Je geeft ze mee op de opdrachtregel, bijvoorbeeld `DEMO_POORT=8080 make demo`. Ze staan niet in `.env.example` en niet in het beheerpaneel: de demo leest geen `.env`, en het beheerpaneel draait in de demo niet.

| Variabele | Standaard | Betekenis |
| --- | --- | --- |
| `DEMO_POORT` | `3080` | De poort van de chat op je laptop |
| `DEMO_MAP` | `~/.cache/govchat-demo` | Waar de geheimen en gegevens van de demo staan. Een volledig pad naar een nieuwe of lege map: `make demo-wissen` verwijdert de hele map, en weigert dat bij een map die de demo niet zelf heeft gemaakt |
| `DEMO_MODEL_URL` | leeg | Een eigen model met een OpenAI-compatibele koppeling in plaats van het nepmodel (zie hieronder) |
| `DEMO_MODEL_NAAM` | leeg | De naam van dat model; verplicht als `DEMO_MODEL_URL` is gezet |
| `DEMO_MODEL_SLEUTEL` | leeg | Een sleutel voor dat model, als het er een vraagt |
| `DEMO_WACHTTIJD` | `900` | Hoeveel seconden `make demo` wacht tot de chat klaar is |

### Met een klein lokaal model

Wil je echte antwoorden zien zonder aanbieder? Draai dan een klein model op je laptop, bijvoorbeeld met [Ollama](https://ollama.com), en wijs de demo ernaartoe:

```sh
ollama pull llama3.2:1b
DEMO_MODEL_URL=http://host.docker.internal:11434/v1 DEMO_MODEL_NAAM=llama3.2:1b make demo
```

Ollama moet dan ook voor containers bereikbaar zijn. Op Linux start je het daarvoor met `OLLAMA_HOST=0.0.0.0 ollama serve`. Een klein model is traag en maakt meer fouten dan een groot model; het is alleen om te kijken. Start je daarna weer gewoon met `make demo`, dan gebruikt de demo opnieuw het nepmodel.

## Van demo naar een echte installatie

Ruim de demo op met `make demo-wissen` en volg [Snel starten](../README.md#snel-starten). Een echte installatie heeft een eigen `.env` met eigen geheimen, een aangesloten taalmodel en inloggen via de organisatie.

## Hoe we controleren dat het klopt

- `tests/demo.test.js` controleert zonder Docker het nepmodel (ook streamen), de configuratie (geen adressen of sleutels) en `scripts/demo.sh` met een nagemaakte `docker`-opdracht: eigen geheimen buiten de repository, geen profielen, alleen `127.0.0.1`, en dat `make demo-wissen` alles opruimt.
- De job *Demo zonder sleutels* in de [end-to-end tests](../tests/e2e/README.md) draait bij elke PR `make demo` op een schone machine zonder `.env`, logt in met het demo-account, stelt een vraag, controleert dat alleen de kern en het nepmodel draaien en dat het binnen tien minuten klaar is, stopt en start opnieuw, en wist alles (`node tests/e2e/demo.js`).
