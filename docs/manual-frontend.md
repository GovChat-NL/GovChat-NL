# Handleiding in de frontend

De chat, de startpagina en de ingangen van het Beleidskompas delen één handleidingvenster voor ingelogde gebruikers: [help.js](../overlay/src/shared/help.js). Voor de ingangen in LibreChat zelf is de [optionele native build](../overlay/native/README.md) nodig. De disclaimer en de juridische links van LibreChat blijven door upstream bepaald.

## Navigatie en indeling

- Navigeren tussen hoofdstukken en onderwerpen blijft binnen het venster. Het verandert de route van de chat niet, wist het concept in het invoerveld niet en verstuurt geen chatbericht.
- Kiest een gebruiker hetzelfde onderwerp opnieuw, dan blijven het overzicht, de kop, de ingeklapte onderdelen en de scrollpositie eromheen staan. Alleen het artikelvak scrolt terug naar boven. Levert een nieuwe rechtencontrole hetzelfde resultaat op, dan blijft de bestaande inhoud staan en wordt het venster niet eerst leeggemaakt.
- Gelijktijdige verversingen van de aanmelding worden samengevoegd. Gewoon navigeren binnen het venster leidt niet tot herhaalde aanmeldverzoeken.
- Tools en Informatie ophalen tonen één inklapbare, platte lijst met de onderdelen die de gebruiker mag zien, zonder statusbadges en zonder geneste categorieën.
- Op een desktop kan het venster aan acht randen en hoeken worden vergroot of verkleind, ook met het toetsenbord. In volledig scherm en op smalle mobiele schermen zijn die handgrepen verborgen. Focus en sluiten blijven toegankelijk.
- Opzoeken, zoeken en afdrukken gebruiken dezelfde inhoud, gefilterd op de rechten van de gebruiker. Interne foutartikelen verschijnen daar nooit in.

## Vraag het de chatbot

[manual-handoff.js](../overlay/src/shared/manual-handoff.js) vraagt de adapter van het invoerveld van LibreChat op. [useManualComposer.ts](../overlay/native/useManualComposer.ts) controleert het huidige account, de revisie van de handleiding, het bereik en de stand van het invoerveld, het actuele concept en of het invoerveld geblokkeerd is. Pas daarna geeft het één expliciete vraag door aan de verzendfunctie van LibreChat.

Eén klik verstuurt de vraag uit de handleiding. Het concept, klaargezette bestanden, citaten en skills van de gebruiker worden daarbij niet overschreven of verbruikt. De koppeling met verzenden en automatisch opslaan zorgt dat het concept van LibreChat blijft en dat lopende bewerkingen behouden blijven wanneer een antwoord start of eindigt. Een geweigerde verzending of een onbekende uitkomst wordt niet automatisch opnieuw geprobeerd, en een verouderde momentopname kan geen dubbele verzending opleveren. Gewone verzendingen vanuit het invoerveld werken zoals altijd.

Ontbreekt de adapter, is de context veranderd, is de gebruiker uitgelogd, staat de handleiding uit of is het invoerveld bezig of geblokkeerd, dan wordt er niets verstuurd. De interface bootst geen verzending na door op knoppen van LibreChat te klikken of het tekstvak te legen en te herstellen. Tests met browserfixtures die alleen de overlay laden, isoleren de adapter bewust. Ze bewijzen dus niet dat verzenden in LibreChat van begin tot eind werkt.

Zie [controles en dekking voor ontwikkelaars](manual-development.md).
