# Uitspraken opzoeken bij de Rechtspraak

De assistent kan uitspraken opzoeken in de open data van de Rechtspraak (`data.rechtspraak.nl`). Daar staan ook
de uitspraken van de Afdeling bestuursrechtspraak van de Raad van State, de hoogste bestuursrechter voor
omgevingsrecht, Woo-zaken, subsidies en ander bestuursrecht. De Raad van State heeft zelf geen open API; zijn
uitspraken staan met een ECLI in deze open data. Standaard zoekt de tool bij de Raad van State. De gebruiker kan
ook vragen naar de Centrale Raad van Beroep, het College van Beroep voor het bedrijfsleven of de Hoge Raad.

De tool staat **standaard uit** en vraagt geen sleutel. Zie ook het [overzicht van externe koppelingen](externe-koppelingen.md).

## Wat de tool doet

| Opdracht | Voorbeeld | Resultaat |
| --- | --- | --- |
| `zoeken` | `{"action":"zoeken","zoekterm":"dwangsom","rechtsgebied":"omgevingsrecht"}` | Uitspraken met ECLI, datum, inhoudsindicatie en link. Optioneel `instantie`, `van`, `tot` en `limiet`. |
| `uitspraak` | `{"action":"uitspraak","ecli":"ECLI:NL:RVS:2026:1234"}` | Instantie, datums, zaaknummers, rechtsgebied, inhoudsindicatie, de beslissing en het begin van de tekst. |

De open data kent geen zoeken op tekst. Met een zoekterm haalt de tool daarom de nieuwste uitspraken binnen de
filters op (hooguit drie keer duizend) en zoekt zelf in de titel en de inhoudsindicatie. Elk woord moet aan het
begin van een woord voorkomen: *dwangsom* vindt ook *dwangsommen*. Een kort woord van hooguit drie tekens, meestal
een afkorting, moet het hele woord zijn: *woo* vindt *Woo-verzoek*, maar niet *woont* of *woonwagen*. Staan niet alle woorden bij één uitspraak, dan geeft de tool de
uitspraken met de meeste van de woorden en meldt dat in `verruimd`; de assistent zegt er dan bij dat de zoekvraag
is verruimd. Zijn niet alle
uitspraken in de periode doorzocht, dan meldt het antwoord dat en kan de gebruiker de periode korter maken of een
rechtsgebied kiezen.

Elke uitspraak krijgt een vaste link `https://deeplink.rechtspraak.nl/uitspraak?id=<ECLI>`.

## Wat de tool niet doet

- Geen juridisch advies. Het antwoord zegt dat een uitspraak over één zaak gaat.
- Geen adviezen van de Afdeling advisering van de Raad van State over wetsvoorstellen.
- Geen uitspraken die niet op rechtspraak.nl zijn gepubliceerd.

## Privacy

Er gaan alleen filters, zoekwoorden of een ECLI naar de Rechtspraak, nooit het gesprek. Gepubliceerde uitspraken
zijn door de Rechtspraak geanonimiseerd (namen staan er als *[appellant]*). De tool slaat niets op.

## Instellingen

| Instelling | Omgevingsvariabele | Standaard |
| --- | --- | --- |
| Aan of uit | `N8N_ORCHESTRATOR_ENABLE_RECHTSPRAAK` | `false` |
| Maximaal aantal uitspraken per antwoord (1 tot 25) | `RECHTSPRAAK_MAX_RESULTS` | `10` |
| Standaardperiode in maanden als de gebruiker niets noemt (1 tot 120) | `RECHTSPRAAK_DEFAULT_MONTHS` | `24` |
| Maximale tekstlengte van één uitspraak (1000 tot 40000 tekens) | `RECHTSPRAAK_MAX_TEXT_CHARS` | `8000` |
| Adres van de bron (alleen omgeving) | `RECHTSPRAAK_API_BASE_URL` | `https://data.rechtspraak.nl` |

De eerste vier stel je ook in onder GovChat Admin → Assistent en modellen → Externe koppelingen; het paneel gaat voor.
