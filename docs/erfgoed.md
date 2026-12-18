# Rijksmonumenten en beschermde gezichten opzoeken

De assistent kan opzoeken of een adres een rijksmonument is of in de buurt van rijksmonumenten ligt, en of de plek
in een rijksbeschermd stads- of dorpsgezicht of in UNESCO-werelderfgoed ligt. De bron is de open dataset
*Beschermde Gebieden Cultuurhistorie* van de Rijksdienst voor het Cultureel Erfgoed (RCE), die PDOK aanbiedt als
OGC API Features (`api.pdok.nl`, CC BY 4.0, geen sleutel).

Dit is de eerste bron uit de verkenning van leefomgevingsdata; het besluit per bron staat in het
[overzicht van externe koppelingen](externe-koppelingen.md#besluit-per-bron-uit-de-verkenning-leefomgevingsdata).
De tool staat **standaard uit**.

## Wat de tool doet

`{"action":"locatie","adres":"Markt 1, Voorbeeldstad"}` of `{"action":"locatie","lat":52.09,"lon":5.12}`, optioneel
met `straal` in meters (0 tot 250, standaard 25) en `limiet`.

Het antwoord bevat:

- de rijksmonumenten binnen de straal, gesorteerd op afstand, met monumentnummer, datum van bescherming en een
  link naar het [monumentenregister](https://monumentenregister.cultureelerfgoed.nl). `op_deze_plek` is waar als
  het monument op het punt zelf ligt;
- de beschermde stads- en dorpsgezichten en het werelderfgoed waarin het punt ligt.

De dataset noemt bij de meeste monumenten geen naam of omschrijving; die staat in het register achter de link.

## Wat de tool niet doet

- Gemeentelijke en provinciale monumenten staan niet in deze bron.
- Geen vergunningcheck: of een verbouwing vergunningplichtig is, staat in het Omgevingsloket.
- Geen eigenaren of bewoners; de dataset bevat ze niet.

## Privacy

Een adres gaat naar de PDOK Locatieserver om er een coördinaat van te maken; daarna gaat alleen een klein
zoekvak rond dat punt naar PDOK. Zet `ERFGOED_ADDRESS_LOOKUP` op `false` als je dat niet wilt.

## Instellingen

| Instelling | Omgevingsvariabele | Standaard |
| --- | --- | --- |
| Aan of uit | `N8N_ORCHESTRATOR_ENABLE_ERFGOED` | `false` |
| Maximaal aantal monumenten per antwoord (1 tot 50) | `ERFGOED_MAX_RESULTS` | `20` |
| Zoeken op adres toestaan | `ERFGOED_ADDRESS_LOOKUP` | `true` |
| Adres van de bron (alleen omgeving) | `ERFGOED_API_BASE_URL` | `https://api.pdok.nl/rce/beschermde-gebieden-cultuurhistorie/ogc/v1` |
| Locatiedienst voor adressen (alleen omgeving) | `KOPPELINGEN_GEOCODER_URL` | PDOK Locatieserver |
