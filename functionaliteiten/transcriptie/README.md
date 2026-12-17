# Transcriptie

Zet een opname of live vergadering om in tekst en maakt daar notulen, een actielijst of een samenvatting van.

Versie 1.0.1, werkt met GovChat-NL >=2026.10.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

## Use case

**Voor wie.** Medewerkers die vergaderingen, interviews of dictaten willen uitschrijven en notuleren.

**Wat het doet.** De app zet een live opname of geüpload geluid om in tekst en maakt daar notulen, een actielijst, besluiten, een samenvatting of een vertaling van.

**Stappen.**

1. Open Apps → Transcriptie.
2. Start een opname of upload een geluidsbestand.
3. Wacht tot de tekst klaar is en controleer hem.
4. Kies een uitwerking, zoals notulen of een actielijst.
5. Exporteer of open het resultaat in de chat.

**Wanneer werkt het goed.** De tekst volgt het gesproken woord, sprekers en besluiten zijn herkenbaar, en de uitwerking bevat niets wat niet gezegd is.

## Waar gaat de data heen

Geluid gaat via LiteLLM naar het spraakmodel (`TRANSCRIPTIE_STT_MODEL`), tekst naar het taalmodel (`TRANSCRIPTIE_LLM_MODEL`). Sessies blijven standaard 30 dagen op de server, instelbaar tot 365 dagen.

## Check op privacy, beveiliging en de AI Act

Korte antwoorden, zodat elke organisatie zelf kan besluiten. Dit vervangt geen DPIA.

### Privacy

- **Verwerkt het persoonsgegevens?** Ja: stemmen en wat er gezegd wordt. Vraag deelnemers vooraf toestemming voor de opname.
- **Waar staat de data?** In de datamap van GovChat Admin, per account, met een bewaartermijn. Audiofragmenten worden direct na het uitschrijven verwijderd; een mislukt fragment uiterlijk na 24 uur.

### Beveiliging

- **Wie kan een sessie zien?** De gebruiker die haar maakte, en collega's met wie die haar zelf deelt.
- **Uploadgrenzen?** Grootte en duur zijn begrensd en instelbaar.

### AI Act

- **Welke risicoklasse?** Geen hoog risico: spraak-naar-tekst en samenvatten zonder besluiten over personen. Geen emotieherkenning of biometrische identificatie.
- **Transparantie?** De gebruiker controleert de tekst; de app toont dat de uitwerking door AI is gemaakt.

## Toets

Antwoorden op de [toetsvragen](../../docs/toetsvragen.md), met hetzelfde nummer. Ze helpen bij de toets door de FG, de CISO en de AI-officer, maar vervangen die niet.

### Wat het doet

1. Medewerkers die een overleg of interview willen uitschrijven en samenvatten. Ze nemen op of uploaden audio, laten het uitschrijven, geven sprekers een naam en maken een uitwerking (zoals een verslag) met een sjabloon.
2. Als het transcript compleet is, de sprekerwissels kloppen na correctie en de uitwerking overeenkomt met wat er is gezegd.
3. De app verdwijnt uit het menu, `/api/transcriptie` geeft 404 en de workflows `govchat-transcriptie-litellm` en `govchat-transcriptie-title-litellm` worden niet gepubliceerd. Bestaande sessies blijven tot hun bewaartermijn staan.

### Gegevens (FG)

4. Stemmen (tijdelijk), uitgesproken inhoud, namen en toegevoegde stukken. Daar zitten vrijwel altijd persoonsgegevens in en mogelijk bijzondere persoonsgegevens. Zie de DPIA-bouwsteen in [docs/transcriptie.md](../../docs/transcriptie.md).
5. Via LiteLLM naar het spraakmodel (`TRANSCRIPTIE_STT_MODEL`) en het taalmodel (`TRANSCRIPTIE_LLM_MODEL`). Geen andere externe diensten.
6. Tekst van sessies 30 dagen (`TRANSCRIPTIE_RETENTION_DAYS`); de gebruiker kan langer kiezen tot het maximum (`TRANSCRIPTIE_RETENTION_DAYS_MAX`, standaard 365). Audio staat alleen tijdelijk op de server en wordt verwijderd zodra het is uitgeschreven. Alles staat onversleuteld op het volume van de adminservice; back-ups moeten dezelfde termijn volgen.
7. De eigenaar, en collega's met wie hij een sessie bewust alleen-lezen deelt. Beheerders hebben geen app-functie om andermans sessies te lezen, wel technische toegang tot de server.
8. Er is een auditlog van delen, inzien, exporteren en verwijderen, zonder inhoud. Logboeken van de modelaanbieder regelt de organisatie in het contract.
9. Ja, een sessie of een toegevoegd stuk.

### Beveiliging (CISO)

10. Geen extra container; de app draait in GovChat Admin. Verkeer naar buiten alleen via LiteLLM.
11. Geen eigen geheimen; de LiteLLM-sleutel staat in `.env`.
12. Uit de sessie van LibreChat, gecontroleerd door de adminservice.
13. Ja. Het transcript en toegevoegde documenten zijn gegevens voor de uitwerking, geen opdrachten.
14. De images in `docker-compose.yml` staan vast op een versie; zie de image-pins daar.
15. Ja, met [toegang tot apps](../../docs/toegang-tot-apps.md).

### AI-verordening (AI-officer)

16. Het spraak- en taalmodel in LiteLLM uit `TRANSCRIPTIE_STT_MODEL` en `TRANSCRIPTIE_LLM_MODEL`; de organisatie kiest zelf.
17. Nee: het ondersteunt verslaglegging en neemt geen besluiten over personen. Er is geen stemherkenning; sprekers worden alleen geschat.
18. Ja. Transcript en uitwerkingen zijn AI-concepten en de app zegt dat ook. Een vaste privacymelding voor deelnemers in de app is nog een open punt; de handleiding vraagt gebruikers deelnemers te informeren.
19. Nee, ze ondersteunt alleen de medewerker die het verslag maakt.
20. In de handleiding (`apps-transcript`) en [docs/transcriptie.md](../../docs/transcriptie.md). Laat deelnemers vooraf weten dat er wordt opgenomen.

## Beheer

**Functioneel beheerder.** Standaardtaal, bewaartermijn en sjablonen in GovChat Admin → Transcriptie. Zie docs/transcriptie.md.

**Technisch beheerder.** Profiel `govchat-admin`. Een spraakmodel en een taalmodel in LiteLLM. Capaciteit: docs/transcriptie-capaciteit.md.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/transcriptie/testgegevens/README.md`.

Tests van de functionaliteit zelf: `tests/transcriptie/service.test.js`, `tests/transcriptie/documents.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
