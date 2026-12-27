# Afbeeldingen maken

GovChat-NL kan een afbeelding maken van een beschrijving in gewone taal. Dat kan op twee plekken: in de chat, waar de assistent zelf een afbeelding maakt als de gebruiker erom vraagt, en in een eigen venster dat de gebruiker opent vanuit het app-menu. Beide staan standaard uit.

Dit document is voor beheerders. Het beschrijft hoe je de functie aanzet, wat gebruikers zien, welke grenzen er gelden en wat er wordt bewaard.

## Twee manieren, twee schakelaars

| Waar | Schakelaar | Standaard |
|---|---|---|
| In de chat, als hulpmiddel van de assistent | `N8N_ENABLE_IMAGE_TOOL` | `false` |
| Het venster vanuit het app-menu | `IMAGE_JOBS_ENABLED` | `false` |

De twee schakelaars staan los van elkaar. Je kunt dus alleen de chat aanzetten, alleen het venster, of allebei.

Let op: de app staat in de standaardlijst van het app-menu, ook als het venster uit staat. Een gebruiker die hem dan opent, krijgt een melding dat de functie niet aan staat. Zet je het venster niet aan, haal de app dan weg onder GovChat Admin, **Apps**.

## Aanzetten

1. **Zorg voor een beeldmodel in LiteLLM.** De modelaanroep loopt via LiteLLM, net als bij de rest van GovChat-NL. Zet de naam van het model in `N8N_LITELLM_IMAGE_MODEL`.
2. **Zet de schakelaar of schakelaars aan** in `.env`: `N8N_ENABLE_IMAGE_TOOL='true'` voor de chat, `IMAGE_JOBS_ENABLED='true'` voor het venster.
3. **Controleer het token voor het venster.** De adminservice roept de workflow aan met `IMAGE_JOBS_WEBHOOK_TOKEN`. Is die leeg, dan wordt `N8N_WEBHOOK_TOKEN` gebruikt.
4. **Herstart** de adminservice en n8n, en laad de workflows opnieuw als je ze hebt gewijzigd (`make reload-workflows`).

Staat de schakelaar voor de chat uit, dan blijft het hulpmiddel bestaan, maar antwoordt het met een nette melding dat het maken van afbeeldingen is uitgeschakeld.

## Wat de gebruiker ziet

**In de chat** vraagt de gebruiker om een afbeelding en verschijnt het resultaat in het gesprek.

**In het venster** vult de gebruiker een beschrijving in, kiest een formaat (vierkant, liggend of staand) en een kwaliteit, en start het maken. Het venster laat zien hoe ver het is. Daarna kan de gebruiker de afbeelding openen in een nieuw tabblad of de verwijzing kopiëren.

## Grenzen

- Een beschrijving in het venster is maximaal 2000 tekens.
- Een gebruiker kan twee afbeeldingen tegelijk laten maken. Een derde aanvraag wordt geweigerd tot er een klaar is.
- `IMAGE_JOBS_CONCURRENCY` bepaalt hoeveel afbeeldingen de adminservice tegelijk laat maken voor alle gebruikers samen. De standaard is 1; de rest wacht in de rij.
- Een gebruiker ziet alleen zijn eigen aanvragen.
- Met [limieten](limieten.md) stel je in hoeveel afbeeldingen een gebruiker of groep per dag en per maand mag maken. Dat geldt voor het venster en voor de chat. Wie zijn limiet bereikt, krijgt een melding met wanneer hij weer afbeeldingen kan maken.
- Het beeldmodel en de aanbieder hebben eigen inhoudsregels en kunnen een beschrijving weigeren.

## Wat er wordt bewaard

| Wat | Hoe lang | Instelling |
|---|---|---|
| Gemaakte afbeeldingen | 30 dagen | `GOVCHAT_GENERATED_IMAGE_RETENTION_DAYS` |
| De aanvraag in het venster (beschrijving, status en resultaat) | 24 uur na afronding | `IMAGE_JOBS_TTL_HOURS` |

Meer over bewaartermijnen staat in [retention-policy.md](retention-policy.md).

## Omgevingsvariabelen

| Variabele | Standaard | Betekenis |
|---|---|---|
| `N8N_ENABLE_IMAGE_TOOL` | `false` | Zet het maken van afbeeldingen in de chat aan |
| `N8N_LITELLM_IMAGE_MODEL` | `gpt-image-1` | Naam van het beeldmodel in LiteLLM |
| `N8N_LITELLM_IMAGE_BASE_URL` | `http://litellm:4000` | Adres van LiteLLM voor afbeeldingen; leeg volgt `LITELLM_URL` |
| `N8N_LITELLM_IMAGE_API_KEY` | leeg | Sleutel voor afbeeldingen; leeg volgt `LITELLM_API_KEY` |
| `N8N_LITELLM_IMAGE_API_VERSION` | `2024-02-01` | API-versie voor aanbieders die daarom vragen |
| `IMAGE_JOBS_ENABLED` | `false` | Zet het venster vanuit het app-menu aan. Bij `false` biedt het app-menu de tegel niet aan |
| `IMAGE_JOBS_WEBHOOK_URL` | `http://n8n:5678/webhook/image-generator` | Adres van de workflow die de afbeelding maakt |
| `IMAGE_JOBS_WEBHOOK_TOKEN` | leeg | Token voor die workflow; leeg volgt `N8N_WEBHOOK_TOKEN` |
| `IMAGE_JOBS_CONCURRENCY` | `1` | Aantal afbeeldingen dat tegelijk wordt gemaakt |
| `IMAGE_JOBS_TTL_HOURS` | `24` | Hoe lang een afgeronde aanvraag bewaard blijft |
| `GOVCHAT_GENERATED_IMAGE_RETENTION_DAYS` | `30` | Hoe lang gemaakte afbeeldingen bewaard blijven |

Deze instellingen staan alleen in `.env`. Ze zijn op dit moment niet aan te passen in het beheerpaneel.

## Als het niet werkt

| Wat je ziet | Wat je controleert |
|---|---|
| Het app-menu toont Afbeeldingen maken niet, of het venster meldt dat de functie niet aan staat | `IMAGE_JOBS_ENABLED` staat op `false`, of de adminservice is na de wijziging niet herstart. |
| De aanvraag mislukt direct | Het token ontbreekt (`IMAGE_JOBS_WEBHOOK_TOKEN` en `N8N_WEBHOOK_TOKEN` zijn beide leeg), of n8n is niet bereikbaar. |
| De aanvraag blijft lang in de rij staan | Er worden al afbeeldingen gemaakt. Verhoog `IMAGE_JOBS_CONCURRENCY` als de aanbieder dat toelaat. |
| De assistent maakt in de chat geen afbeeldingen en zegt dat hij dat niet kan | `N8N_ENABLE_IMAGE_TOOL` staat op `false` (de standaard). De assistent krijgt de afbeeldingstool dan niet aangeboden en bewerkt ook geen bijgevoegde afbeeldingen; een bijgevoegde afbeelding wordt wel gelezen en besproken. Herstart n8n na het wijzigen van de waarde. |
| De aanvraag mislukt met een melding van het model | Controleer de modelnaam en, bij Azure, de API-versie. |
