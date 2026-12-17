# Vertaler

Vertaalt teksten en documenten, met beschermde woorden en een automatische controle per tekstdeel.

Versie 1.0.1, werkt met GovChat-NL >=2026.10.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

## Use case

**Voor wie.** Medewerkers die een tekst of document in een andere taal nodig hebben, bijvoorbeeld voor inwoners die het Nederlands niet goed beheersen.

**Wat het doet.** De app vertaalt een tekst of één document naar de gekozen taal, met beschermde woorden en een controle per tekstdeel.

**Stappen.**

1. Open Apps → Vertaler en kies bron- en doeltaal.
2. Kies de aanspreekvorm.
3. Plak tekst of upload één document.
4. Voeg woorden toe die niet vertaald mogen worden.
5. Kies Vertalen en lees de aandachtspunten.

**Wanneer werkt het goed.** De vertaling is compleet, beschermde woorden staan er letterlijk in, en de controle meldt geen weglatingen.

## Waar gaat de data heen

De tekst gaat via LiteLLM naar het ingestelde model (`VERTALER_MODEL`, standaard `govchat-default`). Geen n8n en geen andere externe diensten. Vertalingen blijven op de server voor het eigen account; uitgelezen uploadtekst 24 uur.

## Check op privacy, beveiliging en de AI Act

Korte antwoorden, zodat elke organisatie zelf kan besluiten. Dit vervangt geen DPIA.

### Privacy

- **Verwerkt het persoonsgegevens?** Alleen als de gebruiker ze in de tekst zet.
- **Waar staat de data?** In de datamap van GovChat Admin, per account. Logboeken van de modelaanbieder regelt de beheerder.

### Beveiliging

- **Kan tekst het model sturen?** Nee; opdrachten in de brontekst worden vertaald, niet uitgevoerd.
- **Wie ziet vertalingen?** Alleen de gebruiker zelf.

### AI Act

- **Welke risicoklasse?** Geen hoog risico: vertaalhulp zonder besluiten over personen.
- **Transparantie?** De app meldt dat de vertaling door AI is gemaakt en toont aandachtspunten.

## Toets

Antwoorden op de [toetsvragen](../../docs/toetsvragen.md), met hetzelfde nummer. Ze helpen bij de toets door de FG, de CISO en de AI-officer, maar vervangen die niet.

### Wat het doet

1. Medewerkers die een tekst of document in een andere taal nodig hebben. Ze kiezen de talen, plakken tekst of uploaden een document, geven eventueel woorden op die niet vertaald mogen worden en vergelijken bron en vertaling.
2. Als alle delen zijn vertaald en de automatische controle (zonder extra AI) niets vond. Deels vertaalde delen worden nooit als vertaling gelabeld.
3. De app verdwijnt uit het menu en `/api/vertaler` geeft 404. Er draait geen eigen workflow. Opgeslagen vertalingen blijven tot hun bewaartermijn staan.

### Gegevens (FG)

4. De tekst die de gebruiker invoert; daar kunnen persoonsgegevens en bijzondere persoonsgegevens in staan als de gebruiker die meegeeft.
5. Via LiteLLM naar het taalmodel uit `VERTALER_MODEL` (standaard `govchat-default`). Geen andere externe diensten.
6. Afgeronde vertalingen 30 dagen per account (`VERTALER_RETENTION_DAYS`); van een upload alleen de uitgelezen tekst, 24 uur. In te stellen via `.env` of GovChat Admin → Vertaler.
7. Alleen de gebruiker zelf; het beheerpaneel toont geen inhoud. De teksten staan onversleuteld op het volume van de adminservice.
8. Het logboek van de adminservice bevat geen inhoud van teksten. Logboeken van de modelaanbieder regelt de organisatie in het contract.
9. Ja, onder *Mijn vertalingen*.

### Beveiliging (CISO)

10. Geen extra container of workflow; de app draait in GovChat Admin. Verkeer naar buiten alleen via LiteLLM.
11. Geen eigen geheimen; de LiteLLM-sleutel staat in `.env`.
12. Uit de sessie van LibreChat, gecontroleerd door de adminservice; nooit uit wat het model invult.
13. Ja. De tekst wordt vertaald, opdrachten erin worden niet uitgevoerd.
14. De images in `docker-compose.yml` staan vast op een versie; zie de image-pins daar.
15. Ja, met [toegang tot apps](../../docs/toegang-tot-apps.md).

### AI-verordening (AI-officer)

16. Het model in LiteLLM uit `VERTALER_MODEL`; de organisatie kiest zelf.
17. Nee. Het is een vertaalhulp zonder besluiten over personen.
18. De vertaling wordt in een AI-app gemaakt en de app toont aandachtspunten per tekstdeel, zodat de gebruiker het resultaat controleert.
19. Nee, ze ondersteunt alleen de medewerker.
20. In de app (aandachtspunten onder het resultaat) en in de handleiding en [docs/vertaler.md](../../docs/vertaler.md).

## Beheer

**Functioneel beheerder.** Talenlijst, standaard beschermde woorden en limieten in GovChat Admin → Vertaler. Zie docs/vertaler.md.

**Technisch beheerder.** Profiel `govchat-admin`. Geen n8n nodig. Een model in LiteLLM.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/vertaler/testgegevens/bericht.txt`.

Tests van de functionaliteit zelf: `tests/vertaler/core.test.js`, `tests/vertaler/service.test.js`, `tests/vertaler/routes.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
