# Mededelingen aan gebruikers

Een beheerder kan een korte mededeling tonen aan alle gebruikers, bijvoorbeeld bij gepland onderhoud, een storing of
een nieuwe functie. De mededeling staat als smalle balk boven de chat, het startscherm en de apps (Versimpelaar,
Vertaler en Transcriptie), en ook op de inlogpagina.

## Wat gebruikers zien

- Eén balk bovenaan de pagina, met de soort mededeling ervoor: **Mededeling** (blauw), **Let op** (geel) of
  **Storing** (rood). De balk volgt het lichte en het donkere thema.
- Optioneel een link voor meer informatie. Een link naar een andere website opent in een nieuw tabblad.
- Een kruisje om de mededeling weg te klikken, als de beheerder dat toestaat. De keuze wordt in de browser bewaard.
  Wijzigt de beheerder de tekst of een instelling, dan verschijnt de mededeling opnieuw.
- De pagina eronder schuift op; er valt niets achter de balk.

Schermlezers lezen een storing direct voor. Andere mededelingen worden voorgelezen zodra de schermlezer klaar is met
waar hij mee bezig was.

## Instellen

De volgorde is per instelling: **keuze in GovChat Admin → omgevingsvariabele → standaard**.

| Instelling in GovChat Admin → Mededeling | Omgevingsvariabele | Standaard |
|---|---|---|
| Mededeling tonen | `GOVCHAT_ANNOUNCEMENT_ENABLED` | `false` |
| Tekst van de mededeling (hooguit 400 tekens) | `GOVCHAT_ANNOUNCEMENT_TEXT` | leeg |
| Soort mededeling: `info`, `waarschuwing` of `storing` | `GOVCHAT_ANNOUNCEMENT_LEVEL` | `info` |
| Link voor meer informatie | `GOVCHAT_ANNOUNCEMENT_LINK_URL` | leeg |
| Tekst van de link | `GOVCHAT_ANNOUNCEMENT_LINK_LABEL` | `Meer informatie` |
| Tonen vanaf | `GOVCHAT_ANNOUNCEMENT_FROM` | leeg (direct) |
| Tonen tot | `GOVCHAT_ANNOUNCEMENT_UNTIL` | leeg (tot je hem uitzet) |
| Gebruikers mogen de mededeling wegklikken | `GOVCHAT_ANNOUNCEMENT_DISMISSIBLE` | `true` |

De omgevingsvariabelen gelden voor de service **govchat-overlay-admin**. Een leeg gelaten variabele betekent de
standaard. Een moment in een omgevingsvariabele heeft een tijdzone nodig, bijvoorbeeld `2027-01-15T18:00:00+01:00`;
in het beheerpaneel kies je datum en tijd in je eigen tijdzone.

In het beheerpaneel staat bij elke instelling waar de huidige waarde vandaan komt: opgeslagen in het paneel, uit de
serverinstellingen of de standaardwaarde. Met "Serverwaarde gebruiken" haal je één keuze weg, met "Alles terug naar de
serverinstellingen" allemaal. De pagina toont een voorbeeld van de balk en de toestand: uit, gepland, nu zichtbaar of
eindtijd voorbij.

Een wijziging is binnen ongeveer vijf minuten bij alle gebruikers zichtbaar, zonder herstart. Gebruikers hoeven de
pagina niet te herladen. Na de eindtijd verdwijnt de mededeling vanzelf.

Regels voor de invoer:

- De tekst is één alinea zonder regeleinden of stuurtekens.
- De link begint met `https://` of met `/` voor een pagina in de eigen omgeving, zoals `/start/`.
- Het eindmoment ligt na het beginmoment.
- Aanzetten kan alleen als er een tekst is.

Een ongeldige waarde in `.env`, zoals een onbekende soort of een eindtijd vóór de begintijd, houdt het starten van het beheerpaneel tegen; de melding in het logboek noemt de variabele. Staat de mededeling in `.env` aan zonder tekst, dan start het beheerpaneel gewoon en wordt er niets getoond.

## Privacy en veiligheid

- **De mededeling is openbaar.** De browser haalt haar op uit `/govchat-overlay/announcement.json`, net als de
  andere gepubliceerde instellingen. Dat bestand is zonder inloggen op te vragen, zodat een storing ook op de
  inlogpagina te zien is. Zet daarom geen namen, interne adressen of andere vertrouwelijke informatie in de tekst.
- **Tekst blijft tekst.** De balk plaatst de mededeling als platte tekst. HTML of scripts in de tekst worden niet
  uitgevoerd maar letterlijk getoond.
- **Alleen veilige links.** Andere adressen dan `https://` of een eigen pad worden geweigerd bij het opslaan, en de
  browser controleert de link opnieuw voordat hij hem toont.
- **Alleen beheerders wijzigen.** De beheerroute vraagt een beheerderssessie en weigert verzoeken vanaf een andere
  website.
- **Bij twijfel niets tonen.** Is de opgeslagen keuze onleesbaar, dan publiceert de service een lege mededeling. Staat
  de mededeling uit of is de eindtijd voorbij, dan staat de tekst niet meer in het gepubliceerde bestand.

## Hoe het werkt

1. De overlay-admin bewaart de keuze van de beheerder in zijn eigen gegevensmap en schrijft de mededeling voor de
   browser naar de publicatiemap ([announcement-settings.js](../services/admin-overlay/admin/lib/announcement-settings.js)).
   Dat gebeurt bij het starten, na elke wijziging en daarna elke minuut, zodat een verlopen mededeling verdwijnt.
2. De GovChat-overlay haalt het bestand op bij het laden van de pagina, daarna elke vijf minuten en wanneer de
   gebruiker terugkeert naar het tabblad ([announcement.js](../overlay/src/shared/announcement.js)).
3. De browser controleert de vorm van het bestand, het venster van begin- en eindtijd en of de gebruiker deze
   mededeling al heeft weggeklikt.

LibreChat is niet aangepast. LibreChat heeft zelf ook een banner, maar die is alleen met een opdracht op de server te
vullen en verschijnt niet in de apps; deze functie staat daar los van.

## Uitrol

1. **overlay-admin**: bouw de image opnieuw (`make rebuild-admin`).
2. **Overlay**: de bestanden in `overlay/src/` worden direct door nginx geserveerd; er is geen build nodig.
3. Geen wijzigingen in n8n, workflows of LibreChat. De functie staat standaard uit.

Terugdraaien: zet "Mededeling tonen" uit.

## Tests

- [Instellingen, publicatie en beheerroute](../tests/announcement/settings.test.js)
- [Weergave in de browser en aansluiting op de pagina's](../tests/overlay/announcement.test.js)

## Bekende beperkingen

- Eén mededeling tegelijk, voor alle gebruikers. Mededelingen per groep of per app zijn er niet.
- De balk schuift de chat op via de opbouw van LibreChat v0.8.8. Controleer de weergave na een LibreChat-upgrade.
- Het wegklikken geldt per browser, niet per account.
