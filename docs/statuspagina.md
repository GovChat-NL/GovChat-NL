# Statuspagina voor beheerders

Op de pagina **Status** in GovChat Admin zie je in één oogopslag of de onderdelen waar GovChat-NL op draait bereikbaar zijn. Dat is de eerste plek om te kijken als een gebruiker meldt dat de chat of een app niet werkt.

## Wat de pagina controleert

| Onderdeel | Wat stilvalt als het niet bereikbaar is |
|---|---|
| Chat (LibreChat) | Niemand kan chatten of inloggen. |
| Taalmodellen (LiteLLM) | Er komen geen antwoorden, vertalingen of transcripties. |
| Assistent en workflows (n8n) | De assistent, de Versimpelaar en het Beleidskompas werken niet. |
| Tekst uit documenten (extractor) | De apps kunnen geen geüploade documenten lezen. |
| Documentverwerking (Tika) | Geüploade bestanden in de chat en nieuwe documenten voor de kennisbank worden niet verwerkt. |
| Kennisbank (Qdrant) | De assistent vindt niets in de kennisbank en in de raadsinformatie. |
| Opslag van het beheerpaneel | Wijzigingen in het beheerpaneel gaan verloren. |
| Back-up | Na een storing of fout kun je gegevens kwijtraken. Deze regel verschijnt pas na de eerste `make backup` en staat op **Storing** als de laatste back-up ouder is dan twee dagen. Zie [back-up en herstel](back-up-en-herstel.md). |
| Uitwijkmodel | Deze regel verschijnt alleen als er een [uitwijkmodel](uitwijkmodel.md) is ingesteld. **Uitgeweken** betekent dat een model de afgelopen 24 uur niet reageerde of zijn limiet bereikte en dat LiteLLM het uitwijkmodel gebruikte; de chat bleef werken. Je ziet hoe vaak en van welk naar welk model. |

Per onderdeel zie je **In orde**, **Storing** of **Onbekend** (en bij het uitwijkmodel **Uitgeweken**), een korte toelichting en de reactietijd. Bovenaan staat een samenvatting en het tijdstip van de laatste controle.

Daaronder staat de versie van GovChat-NL die de server draait, bijvoorbeeld `26.12.0` of `27.03.0-dev (ontwikkelversie)`. Noem die versie als je een storing of fout meldt. De versie staat ook onderaan de zijbalk van elke pagina. Waar ze vandaan komt, staat in [Versies en releases](releases.md#waar-je-de-versie-ziet). De pagina ververst zichzelf elke minuut; met **Nu opnieuw controleren** vraag je direct een nieuwe controle aan.

## Wat de pagina niet controleert

De controle zegt alleen of een onderdeel antwoordt. Ze zegt niet of elk taalmodel werkt, of de sleutel van een modelleverancier nog geldig is, of dat een externe bron bereikbaar is. Staat alles op **In orde** en werkt een antwoord toch niet, kijk dan in de logboeken van het betreffende onderdeel.

## Hoe het werkt

Het beheerpaneel vraagt bij elk onderdeel het vaste controleadres op (bijvoorbeeld `/health`) en wacht hooguit vier seconden op antwoord. De uitkomst wordt vijftien seconden hergebruikt, zodat veel open tabbladen de onderdelen niet belasten. De pagina en de bijbehorende API (`/api/admin/status`) zijn alleen bereikbaar met een beheerderssessie. Interne adressen worden niet aan de browser getoond.

## Instellingen

De statuspagina heeft geen eigen instellingen. Ze gebruikt de adressen die de stack al kent:

| Onderdeel | Variabele | Standaard |
|---|---|---|
| Chat | `LIBRECHAT_INTERNAL_URL` | `http://librechat:3080` |
| Taalmodellen | `LITELLM_URL` | `http://litellm:4000` |
| Workflows | `BELEIDSKOMPAS_N8N_BASE_URL` | `http://n8n:5678` |
| Extractor | `VERSIMPELAAR_EXTRACTOR_URL` | `http://govchat-upload-extractor:8000/text` |
| Tika | `N8N_DOCUMENT_TIKA_URL` | `http://tika:9998/tika` |
| Kennisbank | vast in `docker-compose.yml` | `http://qdrant:6333` |

Draait een onderdeel in jouw omgeving onder een andere naam, dan volgt de statuspagina vanzelf de waarde die je voor dat onderdeel al hebt ingesteld.
