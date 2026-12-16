# Versimpelaar als MCP-server

De Versimpelaar biedt zijn functies aan als MCP-server. MCP (Model Context Protocol) is een open standaard waarmee een taalmodel of agent tools van een app kan gebruiken. Zo kunnen LibreChat Agents, de orkestrator en andere MCP-clients de Versimpelaar gebruiken met precies dezelfde controles als de app zelf.

De MCP-server staat standaard uit. Hij is alleen bereikbaar binnen het Docker-netwerk van GovChat, niet vanaf internet.

## Wat de server kan

Elke tool hoort bij het contract van de Versimpelaar: een vaste beschrijving van de actie, de invoer en het antwoord. Het antwoord is altijd gestructureerd (`structuredContent`) en staat daarnaast als JSON-tekst in `content`.

| Tool | Wat hij doet | Taalmodel nodig |
|---|---|---|
| `versimpelaar_vereenvoudigen` | Herschrijft een tekst of een geüpload document naar B1 of B2, met de feitencontrole van de app. Wacht standaard 40 seconden op het resultaat; daarna geeft hij de stand en de link. | Ja |
| `versimpelaar_status` | Geeft de stand van een eerdere vereenvoudiging, en de tekst als die klaar is. | Nee |
| `versimpelaar_herschrijven` | Past een eerder resultaat aan met een instructie van de gebruiker ("korter", "spreek de lezer aan met je"). De oorspronkelijke tekst blijft de bron voor de feiten. Tot 16.000 tekens. | Ja |
| `versimpelaar_analyseren` | Meet de leesbaarheid met vaste regels: zinslengte, lange zinnen, ambtelijke woorden met een alternatief, moeilijke woorden en een geschat niveau. | Nee |
| `versimpelaar_woordsuggesties` | Stelt namen, afkortingen en vaktermen voor die letterlijk moeten blijven staan, en geeft de standaardlijst van de organisatie. | Nee |
| `versimpelaar_documenten` | Toont de documenten die de gebruiker de afgelopen 24 uur in de app heeft geüpload. Uploaden zelf gaat in de app. | Nee |

Elk resultaat van vereenvoudigen of herschrijven komt in de geschiedenis van de gebruiker. Het antwoord bevat `open_url`, de link die het resultaat in de Versimpelaar opent. Met `PUBLIC_BASE_URL` ingesteld is dat een volledig adres, anders een pad.

Fouten die de gebruiker of het model kan oplossen (te lange tekst, ongeldige invoer, onbekend `job_id`) komen terug als toolresultaat met `isError: true` en een code. Storingen geven een algemene melding zonder technische details.

## Wie de gebruiker is

De server werkt altijd voor één gebruiker, en die komt nooit uit de invoer van het model. De client stuurt bij elk verzoek twee headers mee:

- `Authorization: Bearer <VERSIMPELAAR_MCP_TOKEN>`, het eigen token van de MCP-server. Het webhooktoken van de Versimpelaar-workflow werkt hier niet.
- `X-GovChat-User-Id`, het id van de ingelogde LibreChat-gebruiker. De client vult dit zelf in vanuit zijn eigen sessie.

Een gebruiker ziet en wijzigt alleen zijn eigen werk. Een `job_id` van iemand anders geeft `NOT_FOUND`.

## Aanzetten

1. Maak een lang willekeurig token, bijvoorbeeld met `openssl rand -hex 32`.
2. Zet het in `.env` als `VERSIMPELAAR_MCP_TOKEN` en herstart de beheerservice (`govchat-overlay-admin`).
3. Koppel een client, zoals hieronder.

Zonder token antwoordt de server met 404. nginx sluit `/govchat-api/internal/versimpelaar` af, dus de server is niet via de publieke website bereikbaar.

## Koppelen aan LibreChat Agents

Voeg in `librechat.yaml` een MCP-server toe. LibreChat vult `{{LIBRECHAT_USER_ID}}` per verzoek in met de ingelogde gebruiker; gebruikers kunnen die waarde niet zelf kiezen.

```yaml
mcpServers:
  versimpelaar:
    type: streamable-http
    url: http://govchat-overlay-admin:3002/api/internal/versimpelaar/mcp
    headers:
      Authorization: "Bearer ${VERSIMPELAAR_MCP_TOKEN}"
      X-GovChat-User-Id: "{{LIBRECHAT_USER_ID}}"
    timeout: 120000
    serverInstructions: true
```

Geef LibreChat `VERSIMPELAAR_MCP_TOKEN` mee als omgevingsvariabele. Staat in je LibreChat-versie een lijst met toegestane MCP-adressen aan, zet `govchat-overlay-admin` daar dan op. Zet `timeout` ruim, omdat vereenvoudigen en herschrijven een taalmodel aanroepen.

## Koppelen aan de orkestrator

De orkestrator gebruikt de Versimpelaar nu via de n8n-tool `versimpelaar_b1_tool`; zie [versimpelaar.md](versimpelaar.md). Die blijft werken. De overstap naar deze MCP-server volgt zodra de MCP-client in n8n per aanroep de gebruiker kan meesturen. Tot die tijd kan een n8n-workflow de server ook gewoon met een HTTP-verzoek aanroepen, met dezelfde twee headers en het gebruikers-id van de bridge.

## Testen met de MCP Inspector

Op een machine in hetzelfde netwerk:

```sh
npx @modelcontextprotocol/inspector
```

Kies transport *Streamable HTTP*, vul het adres in en voeg de twee headers toe. Gebruik een testgebruiker, nooit een echte.

## Techniek

- Transport: streamable HTTP zonder sessies. Elk verzoek is één JSON-RPC-bericht in een POST, beantwoord met JSON. GET en DELETE geven 405, batches geven 400.
- Protocolversies: `2025-11-25`, `2025-06-18` en `2025-03-26`. De server antwoordt met de versie van de client als hij die kent, anders met `2025-11-25`.
- Methoden: `initialize`, `ping`, `tools/list` en `tools/call`. Meldingen zonder `id` krijgen 202 zonder inhoud.
- Herschrijven loopt via dezelfde n8n-workflow als vereenvoudigen, met een extra veld `revision` in het verzoek.
- De code staat in `services/admin-overlay/admin/lib/versimpelaar-contract.js` (het contract) en `versimpelaar-mcp.js` (het protocol). De tests staan in `tests/versimpelaar/mcp.test.js`.

## Nog niet

- Inloggen met OAuth via Entra ID, zodat clients buiten het Docker-netwerk de server veilig kunnen gebruiken.
- Een document uploaden via MCP.
- De orkestrator via MCP in plaats van via de n8n-tool.

Zie [Een app aansluiten op GovChat](apps/aansluiten.md) voor de richtlijn waar deze server deel van is.
