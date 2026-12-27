# Functionaliteiten

Een functionaliteit is een los pakket bovenop de [kern](kern-en-profielen.md), zoals de Versimpelaar of het Beleidskompas. Je zet hem bewust aan. Staat hij uit, dan is er voor gebruikers niets van te zien.

## Welke functionaliteiten er zijn

Elke functionaliteit heeft een eigen map in [`functionaliteiten/`](../functionaliteiten/) met een beschrijving voor beheerders, testgegevens, een wijzigingsoverzicht en een korte check op privacy, beveiliging en de AI Act.

| Functionaliteit | Id | Nodig in `COMPOSE_PROFILES` |
| --- | --- | --- |
| [Versimpelaar](../functionaliteiten/versimpelaar/README.md) | `versimpelaar` | `govchat-admin`, `orkestrator` |
| [Vertaler](../functionaliteiten/vertaler/README.md) | `vertaler` | `govchat-admin` |
| [Vergelijken](../functionaliteiten/vergelijken/README.md) | `vergelijken` | `govchat-admin` |
| [Transcriptie](../functionaliteiten/transcriptie/README.md) | `transcriptie` | `govchat-admin` |
| [Anonimiseren](../functionaliteiten/anonimiseren/README.md) | `anonimiseren` | `govchat-admin`, plus `docker-compose.anonimiseren.yml` |
| [Alt-teksten](../functionaliteiten/alt-teksten/README.md) | `alt-teksten` | `govchat-admin` |
| [Beleidskompas](../functionaliteiten/beleidskompas/README.md) | `beleidskompas` | `govchat-admin`, `orkestrator` |
| [Afbeeldingen maken](../functionaliteiten/beeldgeneratie/README.md) | `beeldgeneratie` | `govchat-admin`, `orkestrator` |

Met `COMPOSE_PROFILES='volledig'` of `--profile admin-overlay` draait alles wat nodig is al.

## Aan- en uitzetten

Er is één schakelaar voor alle functionaliteiten:

- **In `.env`:** `GOVCHAT_FUNCTIONALITEITEN`. Je kunt een kommalijst met id's opgeven (bijvoorbeeld `'versimpelaar,vertaler'`), `'alle'` gebruiken, of de waarde leeg laten. Leeg betekent dat alles uit staat.
- **In GovChat Admin → Functionaliteiten:** een vinkje per functionaliteit. Wat je hier opslaat, gaat voor `.env`. Met **Terug naar de serverinstellingen** geldt `.env` weer.

Een nieuwe installatie vanuit `.env.example` begint met alles uit. Een bestaande installatie zonder de regel `GOVCHAT_FUNCTIONALITEITEN` in `.env` houdt alles aan, zoals voorheen.

Een functionaliteit die uit staat:

| Onderdeel | Wat er gebeurt | Wanneer |
| --- | --- | --- |
| App-menu en startscherm | De knop verdwijnt | Direct |
| De app zelf | GovChat Admin beantwoordt elk verzoek aan de API van de app met 404 | Direct |
| De assistent | n8n-bootstrap publiceert de workflows niet en haalt de tools uit de orkestrator | Bij de volgende `make reload-workflows` |
| Containers | Volgen `COMPOSE_PROFILES`, niet deze schakelaar | Bij `docker compose up -d`; ruim op met `make opruimen-uitgezet` |

GovChat Admin kan geen containers starten of stoppen. Op de pagina Functionaliteiten staat welke profielen je keuze nodig heeft.

Een workflow die bij een uitgezette functionaliteit hoort, wordt wel geïmporteerd maar niet gepubliceerd. Dat werkt net als [workflows bewust uit laten](workflows-gericht-laden.md). Kan GovChat Admin de opgeslagen keuze niet lezen, dan stopt de herlaad met een melding, en verbergt het paneel alle functionaliteiten. Zo gaat er nooit iets onbedoeld aan.

![De pagina Functionaliteiten in GovChat Admin](img/functionaliteiten-beheer.png)

## Wat een functionaliteit moet meebrengen

Een functionaliteit, bestaand of nieuw, wordt pas opgenomen als hij aan deze toets voldoet. `tests/agents/functionaliteiten.test.js` controleert de punten die een computer kan controleren.

1. **Use case.** In `README.md` staat voor wie hij is, wat hij doet, welke stappen de gebruiker zet en wanneer hij goed werkt.
2. **Testgegevens.** Verzonnen en gemarkeerd met `VERZONNEN`, in `testgegevens/`. Nooit echte persoonsgegevens.
3. **Automatische test.** `functionaliteit.json` noemt de tests. Dat er niets van te zien is als hij uit staat, controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
4. **Standaard uit.** `"standaard": "uit"` is verplicht.
5. **Los aan en uit te zetten.** Uitzetten raakt alleen de eigen workflows, apps en API's. Een workflow die ook een functionaliteit gebruikt die aan staat, blijft aan.
6. **Alleen wat nodig is.** `profielen` noemt alleen de Compose-profielen die de functionaliteit echt gebruikt.
7. **Duidelijk waar data heen gaat.** `data.taalmodel` in het manifest en de paragraaf *Waar gaat de data heen* in `README.md`.
8. **Korte check op privacy, beveiliging en de AI Act**, met de antwoorden erbij, in `README.md`, en onder de kop *Toets* een antwoord op elke [toetsvraag](toetsvragen.md), met hetzelfde nummer.
9. **Geen geheimen in de code.** Sleutels en adressen komen uit `.env`. De map van een functionaliteit bevat geen code.
10. **Vaste versies.** Geen `latest` of `main` voor images; zie de image-pins in `docker-compose.yml`.
11. **Beschrijving voor de beheerders.** Wat de functioneel en de technisch beheerder moeten doen, in `README.md`.
12. **Eigen versienummer.** `versie` (MAJOR.MINOR.PATCH), `kern` (met welke versies van GovChat-NL hij werkt) en een `CHANGELOG.md`. Een nieuwe MINOR- of MAJOR-versie gaat opnieuw langs de toets.

## Een functionaliteit toevoegen

Maak een map `functionaliteiten/<id>/` met:

```json
{
  "id": "voorbeeld",
  "naam": "Voorbeeld",
  "beschrijving": "Eén zin over wat het doet.",
  "contract": 1,
  "versie": "1.0.0",
  "kern": ">=26.12.0",
  "standaard": "uit",
  "vereist": {},
  "workflows": ["govchat-voorbeeld"],
  "apps": ["voorbeeld"],
  "profielen": ["govchat-admin"],
  "api": ["/api/voorbeeld"],
  "data": { "taalmodel": "LiteLLM (VOORBEELD_MODEL)", "externe_diensten": [] },
  "tests": ["tests/voorbeeld/service.test.js"],
  "testgegevens": ["functionaliteiten/voorbeeld/testgegevens/voorbeeld.txt"]
}
```

- `contract` is de versie van deze afspraken. GovChat-NL weigert een manifest met een andere waarde, zodat een oudere installatie een nieuwer pakket niet half begrijpt.
- `vereist` noemt andere functionaliteiten die aan moeten staan, met een versiebereik, bijvoorbeeld `{"versimpelaar": ">=1.0.0 <2.0.0"}`. Zet een beheerder deze functionaliteit aan zonder de vereiste, dan weigeren het beheerpaneel en de start de keuze met een melding. Een ontbrekend pakket, een versie buiten het bereik of een kring wordt bij het laden geweigerd.

Daarnaast horen er een `README.md`, een `CHANGELOG.md` en een map `testgegevens/` in. Een functionaliteit bevat alleen `.json`, `.md`, `.txt` en `.csv`: beschrijving en testgegevens. Code hoort in de gewone mappen van de repository, waar hij review en tests krijgt. Kijk voor de opbouw naar een bestaande functionaliteit. Voor een app met een eigen scherm volg je ook [een app aansluiten](apps/aansluiten.md).
