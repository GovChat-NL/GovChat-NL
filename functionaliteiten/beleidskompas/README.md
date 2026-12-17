# Beleidskompas

Helpt een beleidsmedewerker bij een beleidsafweging in vier stappen, met bronvermelding.

Versie 1.0.1, werkt met GovChat-NL >=2026.10.0. Wijzigingen staan in [CHANGELOG.md](CHANGELOG.md). Hoe je een functionaliteit aan- en uitzet, staat in [docs/functionaliteiten.md](../../docs/functionaliteiten.md).

## Use case

**Voor wie.** Beleidsmedewerkers die een beleidsafweging willen uitwerken.

**Wat het doet.** De app begeleidt een casus in vier stappen. Per stap zoekt hij passende passages in brondocumenten en geeft een uitwerking met bronnen.

**Stappen.**

1. Open Apps → Beleidskompas.
2. Beschrijf de casus in het gesprek.
3. Doorloop de stappen en lees per stap de uitwerking met bronnen.
4. Geef feedback met duim omhoog of omlaag.
5. Bewerk de uitwerking zelf verder.

**Wanneer werkt het goed.** Elke stap heeft een uitwerking met bronnen die echt in de brondocumenten staan. Zonder taalmodel is de uitvoer duidelijk als voorbeeld gemarkeerd.

## Waar gaat de data heen

De casus gaat via de bridge en n8n naar LiteLLM en het ingestelde model. Casussen zijn gewone LibreChat-gesprekken en volgen het bewaarbeleid van de chat. Feedback is anoniem.

## Check op privacy, beveiliging en de AI Act

Korte antwoorden, zodat elke organisatie zelf kan besluiten. Dit vervangt geen DPIA.

### Privacy

- **Verwerkt het persoonsgegevens?** Alleen als de gebruiker ze in de casus zet.
- **Waar staat de data?** In de LibreChat-database, zoals andere gesprekken.

### Beveiliging

- **Kunnen bronnen het model sturen?** Brondocumenten zijn gegevens, geen instructies.
- **Wie kan de casus zien?** Alleen de gebruiker zelf.

### AI Act

- **Welke risicoklasse?** Geen hoog risico: ondersteuning bij een afweging; het neemt geen besluiten.
- **Transparantie?** De uitwerking noemt bronnen en de medewerker blijft verantwoordelijk.

## Toets

Antwoorden op de [toetsvragen](../../docs/toetsvragen.md), met hetzelfde nummer. Ze helpen bij de toets door de FG, de CISO en de AI-officer, maar vervangen die niet.

### Wat het doet

1. Beleidsmedewerkers die een beleidsvraag stap voor stap willen uitwerken. Ze openen het Beleidskompas, beschrijven een casus en doorlopen de vier stappen; per antwoord kunnen ze feedback geven.
2. Als elke stap een bruikbare uitwerking geeft die op de casus en de bronnen aansluit. Zonder taalmodel geeft stap 1 een als voorbeeld gemarkeerde uitvoer.
3. De app verdwijnt uit het menu, `/api/beleidskompas-feedback` geeft 404 en de workflows van het Beleidskompas worden niet gepubliceerd. Casussen blijven als gesprekken bestaan.

### Gegevens (FG)

4. De casus die de gebruiker beschrijft; daar kunnen persoonsgegevens in staan als de gebruiker die meegeeft. Brondocumenten in het beheerpaneel horen geen persoonsgegevens te bevatten.
5. Via n8n en LiteLLM naar het ingestelde taalmodel. Geen andere externe diensten.
6. Casussen zijn gesprekken in LibreChat en volgen het [bewaarbeleid](../../docs/retention-policy.md) van de chat. De bewaartermijn op de instellingenpagina van het Beleidskompas wordt nog niet afgedwongen. Feedback: de laatste 500 reacties, zonder gebruiker.
7. Casussen alleen de gebruiker zelf. Brondocumenten zijn gedeeld materiaal. Feedback is anoniem zichtbaar in het beheerpaneel.
8. Gesprekken volgen de logging van LibreChat en n8n (mislukte uitvoeringen 718 uur, zie [docs/retention-policy.md](../../docs/retention-policy.md)). Logboeken van de modelaanbieder regelt de organisatie in het contract.
9. Ja, een casus verwijderen kan zoals een gesprek in de chat.

### Beveiliging (CISO)

10. Workflows in n8n (profiel `orkestrator`); geen eigen container. Verkeer naar buiten alleen via LiteLLM.
11. Geen eigen geheimen; n8n gebruikt `LITELLM_URL` en `LITELLM_API_KEY` uit `.env`.
12. Uit de sessie van LibreChat; het taalmodel vult de gebruiker nooit in.
13. Ja. Casus en brondocumenten zijn gegevens voor de workflow, geen instructies.
14. De images in `docker-compose.yml` staan vast op een versie; zie de image-pins daar.
15. Ja, met [toegang tot apps](../../docs/toegang-tot-apps.md).

### AI-verordening (AI-officer)

16. Het model dat in de workflows en het beheerpaneel is ingesteld, via LiteLLM; de organisatie kiest zelf.
17. Nee. Het is een denkhulp voor beleid; besluiten neemt het bestuur.
18. De uitwerkingen komen van een taalmodel in een AI-app; de voorbeelduitvoer zonder taalmodel is uitdrukkelijk als voorbeeld gemarkeerd.
19. Nee, ze ondersteunt alleen de beleidsmedewerker.
20. In [docs/beleidskompas.md](../../docs/beleidskompas.md), inclusief wat nog niet werkt (zoals het afdwingen van de bewaartermijn).

## Beheer

**Functioneel beheerder.** Stappen, hulpvragen en brondocumenten in GovChat Admin → Beleidskompas. Zie docs/beleidskompas.md.

**Technisch beheerder.** Profielen `orkestrator` (n8n en bridge) en `govchat-admin`.

## Testgegevens en test

Testgegevens (verzonnen): `functionaliteiten/beleidskompas/testgegevens/casus.txt`.

Tests van de functionaliteit zelf: `overlay/src/apps/beleidskompas/tests/store.test.js`, `overlay/src/apps/beleidskompas/tests/beleidskompas-api.test.js`. Dat de functionaliteit helemaal weg is als hij uit staat (geen workflow, geen tool, geen knop, geen API), controleren `tests/agents/functionaliteiten.test.js` en `tests/admin/functionaliteiten.test.js` voor elke functionaliteit.
