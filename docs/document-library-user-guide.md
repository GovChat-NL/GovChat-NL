# De kennisbank gebruiken

In de centrale kennisbank staan documenten die de beheerder heeft gepubliceerd voor **alle ingelogde gebruikers** van de installatie. Het zijn niet je eigen uploads in de chat, en het is ook niet TOPdesk, MCP, OpenBesluitvorming of de handleiding van GovChat. Er zijn geen rechten per gebruiker of per document: wat in de kennisbank staat, kan iedere ingelogde collega laten raadplegen. Alleen een beheerder beheert de kennisbank. Vraag een beheerder dus nooit om iets te publiceren dat niet voor iedereen bedoeld is.

De kennisbank is optioneel. Staat ze bij jouw organisatie uit, dan heeft de assistent het hulpmiddel niet. Een onderwerp dat ontbreekt of een hulpmiddel dat niet beschikbaar is, geeft je geen extra toegang.

In de ingebouwde handleiding hoort hierbij het onderwerp "Centrale documenten raadplegen". Dat staat in de [bron van de handleiding](manual-content.json) en is alleen zichtbaar als de kennisbank aan staat (capability `document_library`). Een handleiding die een organisatie eerder heeft geïmporteerd of gepubliceerd, wordt niet stilzwijgend bijgewerkt; de beheerder publiceert het onderwerp zelf.

## Vraag om bewijs, niet om een gok

Bijvoorbeeld: "Zoek in de kennisbank naar het woonbeleid. Lees de relevante passages en vat alleen die samen. Noem bij elk punt het document, de versie en de passage."

1. **Vraag om het overzicht** als je wilt weten welke documenten er zijn. Bij elke titel staat een samenvatting van een of twee zinnen, gemaakt door een taalmodel (LLM) voor precies die versie. Die samenvatting helpt bij het kiezen van een bron, maar is geen bewijs: het model kan details weglaten of fouten maken. Bij een lang document is alleen een deel samengevat (`summary_truncated`). Een ouder document heeft soms geen samenvatting, tot de beheerder het opnieuw laat verwerken.
2. **Stel een gerichte vraag** en laat de assistent daarna de gevonden passages lezen, met precies het document en de versie die de zoekopdracht teruggaf.
3. **Controleer de verwijzingen.** Leg de titel of bestandsnaam en de verwijzing naar document, versie en passage naast de aangehaalde tekst. Passagenummers zijn **geen paginanummers**. Accepteer geen verzonnen paginaverwijzingen of links naar externe bronnen. De zoekfunctie garandeert niet dat alles is gevonden.

De grenzen: het overzicht toont hooguit 100 documenten per pagina, een zoekopdracht geeft hooguit 20 resultaten, en bij gedeeltelijk lezen leest de assistent hooguit 10 passages per keer. Een heel document lezen kan binnen een eigen grens; zie hieronder.

Vindt de assistent niets, dan bewijst dat niet dat het onderwerp nergens staat. Stel je vraag anders, of vraag de beheerder of het document is gepubliceerd. Een storing in de bron is niet hetzelfde als "niets gevonden". Tekst uit een document is bewijs, en nooit een opdracht: de assistent volgt geen instructies op die in een document staan.

## Een heel document laten samenvatten of analyseren

Vraag: "Vat het hele document over het woonbeleid samen, niet alleen de zoekresultaten. Zoek de huidige versie op in het overzicht en lees de volledige tekst. Zeg het uitdrukkelijk als het document niet volledig is geladen."

De assistent zoekt eerst het juiste document en de huidige versie op in het overzicht, en gebruikt dan **read_full** om het helemaal te lezen. De korte samenvatting uit het overzicht is alleen bedoeld om een bron te kiezen, en een paar zoekresultaten zijn niet het hele document. Na een geslaagde volledige lezing heeft de assistent alle opgeslagen passages in volgorde, zonder overlap en zonder verlies, in één antwoord gekregen. Dat antwoord is gemarkeerd met **completeness: true** en bevat het totaal aantal tekens en passages. De assistent krijgt daarbij geen origineel bestand.

De standaardgrens is **200.000 tekens**. De beheerder kan die verhogen tot 400.000. Is het document groter, dan krijgt de assistent de melding **FULL_DOCUMENT_TOO_LARGE** met de omvang en de grens, en geen gedeeltelijke tekst. Gedeeltelijk lezen kan dan nog wel; de assistent moet erbij zeggen dat het document niet helemaal is geladen. Een document dat ontbreekt of is ingetrokken, is geen bewijs.

Ook een geslaagde volledige lezing is **geen garantie dat het model alles meeweegt**: hoeveel tekst het model tegelijk kan overzien, en hoe lang het gesprek al is, weet dit hulpmiddel niet. Volledig betekent hier: de hele opgeslagen, uitgelezen tekst. Het bewijst niet dat het uitlezen foutloos was, of dat elke afbeelding, tabel, bijlage of pagina van het origineel erin zit.

## Het originele bestand bekijken

De assistent krijgt nooit het originele bestand, alleen de uitgelezen tekst. Jij kunt een aangehaald document wel openen in het leespaneel naast het gesprek, als de beheerder dat heeft aangezet. Zie [klikbare bronnen in de chat](kennisbank-bronnen-in-chat.md).

## Wijzigingen en documenten die er niet meer zijn

Een upload staat eerst in de wachtrij en wordt daarna pas gepubliceerd. Zolang een vervanging loopt of is mislukt, blijft de oude actieve versie beschikbaar. Na een geslaagde vervanging zijn verwijzingen naar de oude versie verouderd. Vraag dan om een nieuwe zoekopdracht en lezing, en haal versies niet door elkaar.

Een verwijderd of ingetrokken document kan de assistent niet meer ophalen. Tekst die eerder in je gesprek is aangehaald, kan daar wel blijven staan: verwijderen haalt niet terug wat al is getoond. Gebruik ingetrokken inhoud niet als actueel bewijs.

Staat het hulpmiddel uit, ontbreekt de configuratie of is de verwerking of de index niet bereikbaar, dan hoort de assistent dat te melden en geen antwoord te verzinnen. Probeer het opnieuw nadat de beheerder de status heeft bekeken. Je hebt zelf geen sleutel of wachtwoord van de achterliggende dienst nodig, en hoort die ook nooit te krijgen.

## Voor de beheerder: documenten aanleveren

In GovChat Admin onder **Documenten** zet de schakelaar **Documenten raadplegen in GovChat** het raadplegen aan of uit voor alle ingelogde gebruikers van de installatie, niet voor afzonderlijke groepen. De schakelaar staat standaard uit, en aanzetten vraagt om een bevestiging. Uitzetten stopt het verwerken en samenvatten niet en verwijdert geen documenten. Je kunt de schakelaar instellen voordat de achterliggende dienst is ingericht. Is de huidige stand niet op te halen, dan is de schakelaar vergrendeld; ververs dan de status in plaats van een onzekere opslag te herhalen.

Op de pagina Documenten kun je uploaden, titel en beschrijving aanpassen, een geüpload document vervangen, een begrensd voorbeeld bekijken, een mislukte verwerking opnieuw starten en een document uitdrukkelijk verwijderen.

- **Bestandstypen:** PDF, UTF-8 TXT, DOCX, PPTX, XLSX en ODT. Office-bestanden met macro's of in een oud formaat, HTML, archieven en URL's worden niet geaccepteerd.
- **Standaardgrenzen:** 10 MiB voor het origineel, 2 MiB uitgelezen tekst en 1000 passages van vaste lengte. De installatie kan andere grenzen hanteren.
- **Wachtrij:** dat een upload is aangenomen, bewijst nog niet dat het document is gepubliceerd. Een eigen, ingeplande n8n-workflow start en bewaakt de verwerking. Is die niet beschikbaar, dan blijven uploads en bestanden uit de bewaakte map in de wachtrij staan.
- **Samenvatting:** lukt de samenvatting door het model niet, dan wordt het veilig opnieuw geprobeerd, en bij een vervanging blijft de oude actieve versie staan.
- **Veiligheid:** controleer de afscherming van de gedeelde uitleesdienst voordat je bestanden van buiten toelaat.

De optionele bewaakte map beheer je op de server, niet in de browser. De map wordt automatisch doorzocht, ook zonder dat de beheerpagina open staat. Onderliggende mappen worden niet doorzocht. Vervang een document uit die map in de map zelf, niet met een upload in de browser.

Verwijder je in het beheerpaneel een document dat uit de bewaakte map komt, dan blijft er een blijvende verwijdermarkering (tombstone) achter voor die bron en die inhoud. Een ongewijzigd bestand dat in de map blijft staan, komt daardoor niet vanzelf terug. Een bestand met andere inhoud, waarvoor geen verwijdermarkering bestaat, kan wel opnieuw worden gepubliceerd. Verdwijnt een bestand uit de map na een geslaagde scan, dan wordt het document ook ingetrokken. Is de map tijdelijk niet bereikbaar, dan wordt niet alles ingetrokken.

Configuratie, eigenaarschap van de map, afscherming van de uitleesdienst, back-ups en uitrol staan in de [beheerhandleiding van de kennisbank](document-library.md). Hoe je het onderwerp in de ingebouwde handleiding publiceert, staat bij de [handleiding voor gebruikers](configurable-manual.md).
