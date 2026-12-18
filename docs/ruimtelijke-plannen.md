# Bestemmingsplannen opzoeken

De assistent kan opzoeken welk bestemmingsplan op een adres geldt en welke bestemming, functieaanduidingen en
maatvoering (zoals de maximale bouwhoogte) het plan daar aangeeft. De bron is de Ruimtelijke Plannen API v4 van
het Digitaal Stelsel Omgevingswet, de bron achter ruimtelijkeplannen.nl.

Sinds de Omgevingswet zijn de bestemmingsplannen het tijdelijke deel van het omgevingsplan. Ze gelden tot
uiterlijk 2032 en staan niet als nieuw omgevingsdocument in het DSO. De [Omgevingslokettool](omgevingsloket.md)
noemt per locatie wel welke plannen er zijn, maar niet welke bestemming geldt. Deze tool vult dat aan. Voor
regels in het nieuwe deel van het omgevingsplan blijft de Omgevingslokettool de bron.

De tool staat **standaard uit** en vraagt een gratis sleutel. Zie ook het [overzicht van externe koppelingen](externe-koppelingen.md).

## Wat de tool doet

| Opdracht | Voorbeeld | Resultaat |
| --- | --- | --- |
| `locatie` | `{"action":"locatie","adres":"Markt 1, Voorbeeldstad"}` of `{"action":"locatie","x":176000,"y":318000}` | De plannen op dat punt, geldende plannen eerst, met naam, soort, overheid, planstatus en link naar de viewer. Voor hooguit vijf geldende bestemmingsplannen ook de bestemmingen (met artikelnummer en link naar de planregels), functieaanduidingen en maatvoering op dat punt. Optioneel `soort` en `limiet`. |
| `plan` | `{"action":"plan","id":"NL.IMRO.0000.bpVoorbeeld-VG01"}` | Details van één plan uit een eerder resultaat. |

Het antwoord zegt dat de planregels zelf bepalen wat mag en dat het geen juridisch advies of vergunningcheck is.

## De sleutel aanvragen

1. Vraag een sleutel aan met het [aanvraagformulier van het DSO](https://developer.omgevingswet.overheid.nl/formulieren/api-key-aanvragen-0/).
   Een sleutel voor versie 3 werkt niet op versie 4.
2. Zet hem in `.env` als `RUIMTELIJKE_PLANNEN_API_KEY` en herstart de overlay-admin.
3. Klik in GovChat Admin onder Externe koppelingen → Ruimtelijke plannen op **Verbinding testen**.

## Privacy

Een adres gaat naar de PDOK Locatieserver om er een coördinaat van te maken; alleen die coördinaat gaat naar het
DSO. Zet `RUIMTELIJKE_PLANNEN_ADDRESS_LOOKUP` op `false` als je dat niet wilt; dan werkt de tool alleen met
RD-coördinaten. De tool geeft geen eigenaren of bewoners.

## Instellingen

| Instelling | Omgevingsvariabele | Standaard |
| --- | --- | --- |
| Aan of uit | `N8N_ORCHESTRATOR_ENABLE_RUIMTELIJKE_PLANNEN` | `false` |
| Maximaal aantal plannen per antwoord (1 tot 25) | `RUIMTELIJKE_PLANNEN_MAX_RESULTS` | `10` |
| Zoeken op adres toestaan | `RUIMTELIJKE_PLANNEN_ADDRESS_LOOKUP` | `true` |
| Sleutel (alleen omgeving) | `RUIMTELIJKE_PLANNEN_API_KEY` | leeg |
| Adres van de bron (alleen omgeving) | `RUIMTELIJKE_PLANNEN_API_BASE_URL` | `https://ruimte.omgevingswet.overheid.nl/ruimtelijke-plannen/api/opvragen/v4` |
| Locatiedienst voor adressen (alleen omgeving) | `KOPPELINGEN_GEOCODER_URL` | PDOK Locatieserver |

## Bekende beperking

De koppeling is gebouwd en getest met nagebootste antwoorden volgens de documentatie van het DSO; de testomgeving
kon de API niet bereiken. Controleer na het instellen van de sleutel met **Verbinding testen** en één vraag op een
bekend adres of plannen en bestemmingen goed terugkomen. Wijkt het adres van de API af, pas dan
`RUIMTELIJKE_PLANNEN_API_BASE_URL` aan.
