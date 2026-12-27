# Vergelijken

Vergelijkt twee versies van een document en maakt een was-wordt-tabel, met een optionele toelichting per wijziging door AI.

Versie 1.0.0, werkt met GovChat-NL >=27.03.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

## Use case

**Voor wie.** Medewerkers die een gewijzigde verordening, beleidsnota, regeling of contract voorleggen, zoals juristen, beleidsadviseurs, griffiemedewerkers en inkopers, en die moeten laten zien wat er precies verandert.

**Wat het doet.** De app zet de oude en de nieuwe versie naast elkaar, vindt met vaste regels (zonder taalmodel) wat gewijzigd, nieuw, vervallen of verplaatst is, en toont dat als was-wordt-tabel met per wijziging de plek, zoals het artikel en het lid. Wie wil, laat AI per wijziging een korte toelichting voorstellen. De tabel is te kopiëren en als Word-bestand te downloaden.

**Stappen.**

1. Open Apps → Vergelijken.
2. Plak of upload de oude versie links en de nieuwe versie rechts.
3. Klik op Vergelijken en lees de tabel na.
4. Schrijf waar nodig een toelichting, of laat AI een voorstel doen en pas dat aan.
5. Kopieer de tabel of download het Word-bestand.

**Wanneer werkt het goed.** Elke wijziging tussen de twee versies staat in de tabel met de juiste plek, ongewijzigde tekst staat er niet in, en de tabel is zonder nabewerking in een raadsvoorstel of oplegnotitie te plakken.

## Waar gaat de data heen

De vergelijking gebeurt in GovChat Admin, zonder taalmodel en zonder externe dienst. Alleen als de gebruiker om een toelichting vraagt, gaan de gevonden wijzigingen (plek, oude tekst, nieuwe tekst) via LiteLLM naar het ingestelde model (`VERGELIJKEN_MODEL`, standaard `govchat-default`). Geen n8n. De vergelijking blijft op de server voor het eigen account, standaard 30 dagen.

## Check op privacy, beveiliging en de AI Act

Korte antwoorden, zodat elke organisatie zelf kan besluiten. Dit vervangt geen DPIA.

### Privacy

- **Verwerkt het persoonsgegevens?** Alleen als ze in de documenten staan, bijvoorbeeld namen in een contract. Verordeningen en beleidsnota's zijn meestal openbaar of bedoeld om openbaar te worden.
- **Waar staat de data?** In de datamap van GovChat Admin, per account. Een geüpload bestand wordt niet bewaard, alleen de tekst van een vergelijking. Logboeken van de modelaanbieder regelt de beheerder.

### Beveiliging

- **Kan een document het model sturen?** De was- en wordt-teksten komen uit de vergelijking zelf, nooit uit het model. Voor de toelichting geldt de tekst als gegevens, niet als opdracht; het antwoord moet een vaste vorm hebben en wordt als platte tekst getoond.
- **Wie ziet de vergelijkingen?** Alleen de gebruiker zelf.

### AI Act

- **Welke risicoklasse?** Geen hoog risico: de vergelijking is geen AI, en de toelichting is schrijfhulp zonder besluiten over personen.
- **Transparantie?** Een toelichting van AI is in de app als zodanig gemarkeerd en het Word-bestand vermeldt het. De hulp in de app legt uit dat de vergelijking zelf zonder AI wordt gemaakt.

## Toets

Antwoorden op de [toetsvragen](../../docs/toetsvragen.md), met hetzelfde nummer. Ze helpen bij de toets door de FG, de CISO en de AI-officer, maar vervangen die niet.

### Wat het doet

1. Medewerkers die een gewijzigd document voorleggen. Ze zetten de oude en de nieuwe versie naast elkaar, lezen de was-wordt-tabel na, schrijven waar nodig een toelichting en nemen de tabel mee naar hun eigen stuk.
2. Als elke wijziging in de tabel staat met de juiste plek. De vergelijking is reproduceerbaar: dezelfde invoer geeft dezelfde tabel. De tests controleren dat beide versies uit het resultaat terug te bouwen zijn, zodat er niets wegvalt.
3. De app verdwijnt uit het menu en `/api/vergelijken` geeft 404. Er draait geen eigen workflow of container. Bewaarde vergelijkingen blijven tot hun bewaartermijn staan.

### Gegevens (FG)

4. De tekst van de twee versies die de gebruiker plakt of uploadt. Daar kunnen persoonsgegevens in staan, bijvoorbeeld namen en adressen in een contract.
5. Zonder toelichting nergens heen. Met toelichting via LiteLLM naar het model uit `VERGELIJKEN_MODEL`: per wijziging de plek, de oude en de nieuwe tekst. De ongewijzigde tekst gaat niet mee. Geen andere externe diensten.
6. De vergelijking (wijzigingen, ongewijzigde tekst ertussen en toelichtingen), per account in de datamap van GovChat Admin, standaard 30 dagen (`VERGELIJKEN_RETENTION_DAYS`). In te stellen via `.env` of GovChat Admin → Vergelijken. Het geüploade bestand zelf wordt niet bewaard.
7. Alleen de gebruiker zelf; het beheerpaneel toont alleen aantallen. De teksten staan onversleuteld op het volume van de adminservice.
8. Het logboek van de adminservice bevat geen teksten, alleen foutcodes. Logboeken van de modelaanbieder regelt de organisatie in het contract.
9. Ja, in de lijst *Mijn vergelijkingen*. Bij een AVG-verzoek telt de app mee.

### Beveiliging (CISO)

10. Geen extra container of workflow; de app draait in GovChat Admin. Bestanden worden gelezen door de bestaande extractor. Verkeer naar buiten alleen via LiteLLM, en alleen voor de toelichting.
11. Geen eigen geheimen; de LiteLLM-sleutel staat in `.env` (`VERGELIJKEN_LITELLM_API_KEY` of `LITELLM_API_KEY`).
12. Uit de sessie van LibreChat, gecontroleerd door de adminservice; nooit uit wat het model invult.
13. Ja. De tabel zelf komt niet uit het model. Voor de toelichting krijgt het model de regel dat de teksten gegevens zijn, moet het antwoorden in een vaste vorm, en wordt het antwoord als platte tekst getoond. Tekst uit documenten wordt nergens als HTML uitgevoerd.
14. Er komt geen image en geen nieuwe bibliotheek bij. Het Word-bestand gebruikt de bibliotheek die al voor Office-documenten wordt gebruikt.
15. Ja, met [toegang tot apps](../../docs/toegang-tot-apps.md).

### AI-verordening (AI-officer)

16. Voor de vergelijking geen. Voor de toelichting het model in LiteLLM uit `VERGELIJKEN_MODEL`; de organisatie kiest zelf.
17. Nee. Het is een hulpmiddel bij het opstellen van stukken, zonder besluiten over personen.
18. De app legt in de hulp uit dat de vergelijking zonder AI wordt gemaakt. Een toelichting van AI heeft in de app een label tot de gebruiker hem aanpast, en het Word-bestand vermeldt dat de toelichtingen voorstellen van AI zijn.
19. Nee, ze ondersteunt alleen de medewerker.
20. In de app (bij de toelichting en in de hulp), in de handleiding en in [docs/vergelijken.md](../../docs/vergelijken.md).

## Beheer

**Functioneel beheerder.** Koppen van de kolommen, de toelichting door AI (aan of uit, model), limieten en bewaartermijn in GovChat Admin → Vergelijken. Zie docs/vergelijken.md.

**Technisch beheerder.** Profiel `govchat-admin`. Geen n8n nodig. Voor de toelichting een model in LiteLLM; voor uploads van PDF en Word de extractor die ook de Versimpelaar gebruikt.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/vergelijken/testgegevens/verordening-was.txt` en `verordening-wordt.txt`, twee versies van een verzonnen verordening.

Tests van de functionaliteit zelf: `tests/vergelijken/core.test.js`, `tests/vergelijken/service.test.js`, `tests/vergelijken/routes.test.js`, `tests/vergelijken/settings.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
