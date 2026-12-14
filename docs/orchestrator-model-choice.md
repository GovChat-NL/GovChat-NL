# Modelkeuze voor de orkestrator (Luna / Terra / Sol)

Gebruikers kiezen in de modelkiezer van LibreChat tussen **Luna**, **Terra** en **Sol**.
Alle drie gebruiken dezelfde orkestrator-workflow in n8n; alleen het taalmodel verschilt.
LibreChat zelf is niet aangepast: alles loopt via standaardconfiguratie.

## Hoe de keuze doorloopt

1. **LibreChat** (`librechat.yaml` → `modelSpecs`): drie specs op endpoint
   `govchat-orchestrator` met model `luna`, `terra` of `sol`. Luna is de standaard.
2. **Bridge** (`bridge/models.json`): elk model wijst naar dezelfde webhook met
   `?model=<naam>`. De bridge stuurt het modelveld zelf niet naar n8n; de query wel.
3. **n8n** (`OpenAI Chat Model (Orchestrator)`): leest `query.model` van de webhook en kiest
   het LiteLLM-model uit `N8N_ORCHESTRATOR_MODEL_LUNA|TERRA|SOL`. Onbekend of leeg → Luna.
4. **LiteLLM** (`litellm/config.yaml`): `gpt-5.4`, `gpt-6.1-terra`, `gpt-6.2-sol`.

Bestaande gesprekken met model `govchat-orchestrator` blijven werken en gebruiken Luna.

## Beheer

| Variabele | Standaard |
|---|---|
| `N8N_ORCHESTRATOR_MODEL_LUNA` | `gpt-5.4` |
| `N8N_ORCHESTRATOR_MODEL_TERRA` | `gpt-6.1-terra` |
| `N8N_ORCHESTRATOR_MODEL_SOL` | `gpt-6.2-sol` |

Labels en omschrijvingen pas je aan in `librechat.yaml`. Een extra keuze vraagt een spec,
een bridge-regel en een tak in de n8n-expressie.

- De orkestratornaam (Admin → Orchestrator) blijft het endpointlabel. Specs krijgen die naam
  alleen als er precies één orkestrator-spec is; bij meerdere houden ze hun eigen label.
- `GOVCHAT_MINIMAL_UI=true` behoudt de modelkeuze (alleen orkestrator-specs).
