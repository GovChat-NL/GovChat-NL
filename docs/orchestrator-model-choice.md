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

- Je praat altijd met de assistent (de orkestratornaam uit Admin → Orchestrator, bv. LAICA).
  De naamoverlay zet die naam als afzender (`preset.modelLabel`) op elke orkestrator-spec;
  Luna/Terra/Sol zie je alleen in de kiezer. De modelnaam komt niet in de prompt.
- `interface.modelSelect: false`: de kiezer toont alleen Luna/Terra/Sol, geen technische
  endpoints, "My Agents" of Beleidskompas (apps lopen via de orkestrator). Zet op `true` om
  die terug te halen. Bewust géén `modelSpecs.enforce`: dat weigert elk verzoek zonder spec,
  zoals bestaande gesprekken, de Beleidskompas-app en de smoke-tests.
- `GOVCHAT_MINIMAL_UI=true` behoudt de modelkeuze (alleen orkestrator-specs).
