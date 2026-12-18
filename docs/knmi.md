# Weer- en klimaatgegevens van het KNMI

De assistent kan gemeten weergegevens van KNMI-weerstations ophalen: neerslag, gemiddelde, minimum- en
maximumtemperatuur, zonneschijnduur, windsnelheid en verdamping. Per dag, per maand of per jaar, en ook als
gemiddelde over veel jaren, zoals de gemiddelde julineerslag over 1991-2020. Dat helpt bij vragen over
klimaatadaptatie, droogte, wateroverlast en evenementen. De bron is de EDR API van het
[KNMI Data Platform](https://developer.dataplatform.knmi.nl/apis/).

De tool staat **standaard uit** en vraagt een gratis sleutel. Zie ook het [overzicht van externe koppelingen](externe-koppelingen.md).

## Wat de tool doet

| Opdracht | Voorbeeld | Resultaat |
| --- | --- | --- |
| `stations` | `{"action":"stations","zoekterm":"Maastricht"}` | Stations met naam en ligging, om het dichtstbijzijnde te kiezen. |
| `metingen` | `{"action":"metingen","station":"Maastricht","van":"2024-07-01","tot":"2024-07-31","per":"maand","grootheden":["neerslag"]}` | Een tabel (kolommen en rijen), een samenvatting en, bij meer dan één periode, invoer voor de grafiektool. |
| `grootheden` | `{"action":"grootheden"}` | Welke grootheden de collectie heeft. |

Neerslag, zonneschijn en verdamping worden per periode opgeteld; temperatuur en wind gemiddeld; minimum- en
maximumtemperatuur geven het laagste en hoogste. Met `maanden` (bijvoorbeeld `[7]`) telt alleen die maand mee.
Bij `per` maand of jaar geeft de samenvatting het gemiddelde van de perioden: dat is het klimaatgemiddelde.
Ontbrekende meetdagen tellen niet mee en staan in het antwoord.

De tabel kan het model met de [datasettool](datasets.md) in Excel zetten, en het veld `grafiek` geeft het
ongewijzigd door aan de [grafiektool](grafieken-in-de-chat.md). Zo typt het model geen cijfers over.

## De sleutel aanvragen

1. Vraag een gratis sleutel aan op het [KNMI Data Platform](https://developer.dataplatform.knmi.nl/apis). Er
   geldt een fair-use-beleid; de tool bewaart antwoorden een uur in het geheugen.
2. Zet hem in `.env` als `KNMI_API_KEY` en herstart de overlay-admin.
3. Klik in GovChat Admin onder Externe koppelingen → KNMI op **Verbinding testen**.

## Instellingen

| Instelling | Omgevingsvariabele | Standaard |
| --- | --- | --- |
| Aan of uit | `N8N_ORCHESTRATOR_ENABLE_KNMI` | `false` |
| Standaardstation als de gebruiker geen plaats noemt | `KNMI_DEFAULT_STATION` | leeg |
| Langste periode per opvraging in jaren (1 tot 40) | `KNMI_MAX_YEARS` | `30` |
| Sleutel (alleen omgeving) | `KNMI_API_KEY` | leeg |
| Adres en collectie (alleen omgeving) | `KNMI_EDR_BASE_URL`, `KNMI_EDR_COLLECTION` | `https://api.dataplatform.knmi.nl/edr/v1`, `daily-in-situ-meteorological-observations-validated` |

## Privacy en grenzen

Er gaan alleen een station, een periode en grootheden naar het KNMI. De tool heeft alleen metingen uit het
verleden, geen weersverwachting. Een station meet op één plek; het antwoord noemt welk station is gebruikt.

## Bekende beperking

De koppeling is gebouwd en getest met nagebootste antwoorden volgens de documentatie van het KNMI; de testomgeving
kon de API niet bereiken. De tool leest de namen van de grootheden uit de collectie zelf en de eenheden uit het
antwoord. Controleer na het instellen van de sleutel met **Verbinding testen** en één vraag (bijvoorbeeld de
neerslag in De Bilt in een bekende maand) of de cijfers kloppen. Gebruikt het KNMI een andere collectie, pas dan
`KNMI_EDR_COLLECTION` aan.
