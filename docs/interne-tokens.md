# Interne tokens: één token per functie

De onderdelen van GovChat-NL praten onderling met een token: een lange, willekeurige waarde die alleen de twee betrokken onderdelen kennen. Elke functie heeft een eigen token. Lekt er één, dan geeft dat geen toegang tot de andere functies.

Tot en met december 2026 vielen deze tokens terug op `N8N_WEBHOOK_TOKEN` als ze leeg waren. Die terugval is vervallen. Een leeg token betekent nu dat de functie weigert.

## Welke tokens zijn er

| Variabele | Wie stuurt het | Wie controleert het | Waarvoor |
|---|---|---|---|
| `N8N_WEBHOOK_TOKEN` | de bridge | n8n | Chatverzoeken naar de orkestrator en Beleidskompas. |
| `CRAWLER_INTERNAL_TOKEN` | n8n, de bridge en LibreChat | het beheerpaneel | Interne routes van het beheerpaneel: prompt en modelkeuze, utility-tools, Office-tools, handleiding, projectcontext en de crawler. |
| `OBV_STATS_TOKEN` | n8n | de statistiekdienst | Statistieken over OpenBesluitvorming. |
| `VERSIMPELAAR_WEBHOOK_TOKEN` | het beheerpaneel en n8n | n8n en het beheerpaneel | De Versimpelaar-webhook en het bewaren van chatresultaten in de Versimpelaar-geschiedenis. |
| `IMAGE_JOBS_WEBHOOK_TOKEN` | het beheerpaneel | n8n | Afbeeldingen maken via de wachtrij. Alleen nodig als `IMAGE_JOBS_ENABLED=true`. |
| `CRAWLER_N8N_WEBHOOK_TOKEN` | het beheerpaneel | n8n | Een crawlerrun starten vanuit het beheerpaneel. |

`API_PROXY_TOKEN` en `GOVCHAT_UTILITY_API_TOKEN` zijn optionele andere namen voor hetzelfde kanaal als `CRAWLER_INTERNAL_TOKEN` (n8n naar het beheerpaneel). Laat je ze leeg, dan geldt `CRAWLER_INTERNAL_TOKEN`. Ze vallen niet meer terug op `N8N_WEBHOOK_TOKEN`.

`BELEIDSKOMPAS_N8N_WEBHOOK_TOKEN` is vervallen. De Beleidskompas-workflows worden door de bridge aangeroepen en controleren daarom `N8N_WEBHOOK_TOKEN`. Je kunt de regel uit `.env` verwijderen.

Het beheerpaneel krijgt `N8N_WEBHOOK_TOKEN` niet meer te zien.

## Tokens aanmaken of migreren

Draai in de map van de repository:

```bash
scripts/migrate-function-tokens.sh --check   # laat zien wat ontbreekt, wijzigt niets
scripts/migrate-function-tokens.sh           # vult ontbrekende tokens in .env
```

Het script geeft elk leeg token een nieuwe willekeurige waarde en vervangt een token dat gelijk is aan `N8N_WEBHOOK_TOKEN`. Tokens die al een eigen waarde hebben blijven staan. Voor het wijzigt maakt het een reservekopie van `.env` in dezelfde map. Het script toont geen tokenwaarden.

Maak daarna de onderdelen opnieuw aan, zodat ze de nieuwe waarden inlezen, en laad de workflows opnieuw:

```bash
docker compose up -d --force-recreate n8n n8n-runners govchat-overlay-admin n8n-openai-bridge librechat openbesluitvorming-statistics
make reload-workflows
```

Gebruik je een eigen manier om geheimen te beheren, zet de variabelen uit de tabel dan daar. Geef elk een eigen waarde van minstens 32 tekens.

## Wat je merkt als een token ontbreekt

- De statistiekdienst start niet zonder `OBV_STATS_TOKEN` en blijft herstarten.
- Het beheerpaneel meldt bij het opstarten in zijn log welke tokens ontbreken. De bijbehorende routes antwoorden met 503.
- De Versimpelaar meldt dat de workflow niet is geconfigureerd.
- Utility-tools, Office-tools, de kennisbanktool en de crawler geven een fout over ontbrekende interne authenticatie.

## Een token vervangen

Zet een nieuwe waarde in `.env` en maak de onderdelen uit de tabel die het token sturen of controleren opnieuw aan. Een gelekt token is pas opgelost als het is vervangen; zie ook [SECURITY.md](../SECURITY.md).
