# Bronnen: wat kan de assistent ermee, en wat niet

GovChat kan achttien bronnen raadplegen: twee van de eigen organisatie en zestien openbare bronnen van de overheid en de EU. Dit document laat per bron zien welke vragen werken en welke niet, met voorbeeldvragen die je zo kunt overnemen in een instructie of een nieuwsbericht voor medewerkers. Het is voor beheerders en voor wie medewerkers uitlegt wat de assistent kan.

Hoe je een bron aanzet en instelt, staat in het document per bron en in [hulpmiddelen in de chat](orchestrator-utility-tools.md). Sleutels, uitgaand verkeer en de afweging per leefomgevingsbron staan in [externe koppelingen](externe-koppelingen.md).

## Overzicht

| Bron | Wat je ermee kunt | Voorbeeldvraag | Sleutel | Tool | Document |
| --- | --- | --- | --- | --- | --- |
| [Kennisbank](#kennisbank) | Zoeken in de documenten van de eigen organisatie, met een verwijzing naar de passage | *Wat staat er in ons woonbeleid over starterswoningen? Verwijs naar de passage.* | Geen | `document_library` | [document-library.md](document-library.md) |
| [TOPdesk](#topdesk) | Zoeken in de kennisitems van de servicedesk | *Hoe meld ik een kapotte laptop? Geef de stappen uit het kennisartikel.* | Koppeling met TOPdesk | `TOPdesk-workflow` | [topdesk-knowledge-items.md](topdesk-knowledge-items.md) |
| [OpenBesluitvorming](#openbesluitvorming) | Vergaderstukken, moties en amendementen doorzoeken, en aantallen tellen | *Welke moties over woningbouw zijn er in 2025 ingediend? Geef datum en link.* | Geen | `OpenBesluitvorming-workflow` | [openbesluitvorming-ingestion.md](openbesluitvorming-ingestion.md) |
| [Wet- en regelgeving](#wet--en-regelgeving) | De geldende tekst van een artikel uit een wet, AMvB of ministeriële regeling, ook op een eerdere datum | *Wat zegt artikel 5.1 van de Woo? Geef de letterlijke tekst met link.* | Geen | `wetten` | [wetten-opzoeken.md](wetten-opzoeken.md) |
| [Lokale regelgeving](#lokale-regelgeving) | De geldende tekst van verordeningen, beleidsregels en mandaatbesluiten van gemeenten, provincies en waterschappen | *Wat zegt onze subsidieverordening over voorschotten?* | Geen | `lokale_regelgeving` | [lokale-regelgeving.md](lokale-regelgeving.md) |
| [CBS StatLine](#cbs-statline) | Officiële cijfers per land, provincie, gemeente, wijk of buurt, door te zetten naar een grafiek of Excel | *Hoeveel inwoners hadden Maastricht en Venlo op 1 januari in de laatste vijf jaar? Maak er een lijngrafiek van.* | Geen | `cbs_statline` | [cbs-statline.md](cbs-statline.md) |
| [PDOK](#pdok) | Bij een adres of postcode de gemeente, wijk, buurt, het waterschap, het perceel en de coördinaten | *In welke gemeente, wijk en buurt ligt Limburglaan 10 in Maastricht, en welk waterschap hoort daarbij?* | Geen | `pdok` | [pdok-locaties.md](pdok-locaties.md) |
| [Officiële bekendmakingen](#officiele-bekendmakingen) | Gepubliceerde besluiten, vergunningen, regelingen en Kamerstukken zoeken, tellen en lezen | *Welke omgevingsvergunningen rond het Vrijthof heeft Maastricht dit jaar bekendgemaakt?* | Geen | `bekendmakingen` | [officiele-bekendmakingen.md](officiele-bekendmakingen.md) |
| [Omgevingsloket (DSO)](#omgevingsloket-dso) | Welke omgevingsvisies, omgevingsverordeningen en omgevingsplannen er zijn, op naam, bestuurslaag of adres | *Welke omgevingsdocumenten van de provincie gelden op Limburglaan 10 in Maastricht?* | Gratis sleutel van het DSO | `omgevingsloket` | [omgevingsloket.md](omgevingsloket.md) |
| [Rechtspraak](#rechtspraak) | Uitspraken van de Raad van State en andere hoogste bestuursrechters zoeken en lezen, met ECLI en link | *Welke uitspraken deed de Raad van State de afgelopen twee jaar over windturbines?* | Geen | `rechtspraak` | [rechtspraak.md](rechtspraak.md) |
| [KVK Handelsregister](#kvk-handelsregister) | Bij een KVK-nummer de rechtsvorm, de activiteiten en of de onderneming actief is | *Wat is de rechtsvorm van de onderneming met KVK-nummer 17085815, en is die nog actief?* | Geen; zoeken op naam vraagt een eigen, betaalde sleutel | `kvk` | [kvk-handelsregister.md](kvk-handelsregister.md) |
| [Ruimtelijke plannen](#ruimtelijke-plannen) | Welk bestemmingsplan op een adres geldt, met bestemming, aanduidingen en maatvoering | *Welk bestemmingsplan geldt op Markt 1 in Sittard, en welke bestemming en bouwhoogte staan daarin?* | Gratis sleutel van het DSO | `ruimtelijke_plannen` | [ruimtelijke-plannen.md](ruimtelijke-plannen.md) |
| [KNMI](#knmi) | Gemeten neerslag, temperatuur, zon en wind per dag, maand of jaar, en klimaatgemiddelden | *Hoeveel neerslag viel er in juli 2024 in Maastricht, en hoe verhoudt dat zich tot het gemiddelde van juli over dertig jaar?* | Gratis sleutel van het KNMI | `knmi` | [knmi.md](knmi.md) |
| [Erfgoed](#erfgoed) | Of een adres een rijksmonument is of in een beschermd stads- of dorpsgezicht of werelderfgoed ligt | *Is Vrijthof 47 in Maastricht een rijksmonument, en ligt het in een beschermd stadsgezicht?* | Geen | `erfgoed` | [erfgoed.md](erfgoed.md) |
| [Europese aanbestedingen (TED)](#europese-aanbestedingen-ted) | Aankondigingen en gunningen boven de Europese drempels, op zoekwoord, land, CPV-code, soort, periode en koper | *Welke provincies hebben de afgelopen twee jaar laadpalen aanbesteed of gegund?* | Geen | `ted` | [ted-aanbestedingen.md](ted-aanbestedingen.md) |
| [Register van Overheidsorganisaties](#register-van-overheidsorganisaties) | Overheidsorganisaties op naam, afkorting of soort, met adressen en een link naar het register | *Wat is het postadres van de RDW?* | Geen | `overheidsorganisaties` | [overheidsorganisaties.md](overheidsorganisaties.md) |
| [Algoritmeregister](#algoritmeregister) | Welke algoritmes en AI-systemen overheden hebben geregistreerd, en hoe ze die beschrijven | *Welke algoritmes heeft de provincie Limburg geregistreerd?* | Geen | `algoritmeregister` | [algoritmeregister.md](algoritmeregister.md) |
| [Voertuiggegevens (RDW)](#voertuiggegevens-rdw) | Bij een kenteken het merk, de brandstof, de emissieklasse, de APK-datum en of het voertuig verzekerd is | *Welke emissieklasse en brandstof heeft het voertuig met kenteken QQ-555-Q?* | Geen | `rdw` | [rdw-voertuiggegevens.md](rdw-voertuiggegevens.md) |

Alle bronnen staan standaard uit, behalve OpenBesluitvorming en TOPdesk, die werken zodra hun koppeling is ingericht. Een bron die uit staat, wordt het model niet aangeboden.

## Wat voor elke bron geldt

- **De assistent zoekt op en citeert; hij oordeelt niet.** Je krijgt de tekst, het cijfer of het document met de bron en een link. Of iets in een concreet geval mag, blijft een vraag voor een vakspecialist of jurist.
- **Geen gegevens over personen.** Eigenaren, bewoners, bestuurders en medewerkers geeft geen enkele bron. Vraagt iemand er toch om, dan zegt de assistent dat het niet kan.
- **Niets vinden is geen bewijs.** Een leeg resultaat betekent dat de bron met deze zoekwoorden niets gaf. De assistent zegt dat erbij.
- **Lezen, niet schrijven.** De assistent wijzigt niets in een bron en dient niets in.
- **Alleen de zoekvraag gaat naar buiten.** Een adres, een kenteken, een KVK-nummer of zoekwoorden, nooit het gesprek.

## Bronnen van de eigen organisatie

<a id="kennisbank"></a>

### Kennisbank

Bron: Documenten die de beheerder publiceert. Zoeken in de documenten van de eigen organisatie, met een verwijzing naar de passage. Details: [document-library.md](document-library.md).

**Dit kan**

- *Wat staat er in ons woonbeleid over starterswoningen? Verwijs naar de passage.*
- *Welke stappen beschrijft ons inkoopbeleid voor een opdracht onder de drempel?*

**Dit kan niet**

- *Wat staat er in het memo dat mijn collega vorige week rondstuurde?* De kennisbank bevat alleen wat de beheerder heeft gepubliceerd. Upload het memo zelf in het gesprek.
- *Zoek alleen in documenten die ik mag zien.* Er zijn geen rechten per document: iedereen die is aangemeld, kan de hele kennisbank raadplegen.

<a id="topdesk"></a>

### TOPdesk

Bron: Kennisitems uit TOPdesk. Zoeken in de kennisitems van de servicedesk. Details: [topdesk-knowledge-items.md](topdesk-knowledge-items.md).

**Dit kan**

- *Hoe meld ik een kapotte laptop? Geef de stappen uit het kennisartikel.*
- *Is er een kennisartikel over thuiswerken en vpn?*

**Dit kan niet**

- *Wat is de status van mijn melding van gisteren?* De assistent leest alleen kennisitems, geen meldingen. Kijk in TOPdesk zelf.
- *Maak een melding aan voor mijn kapotte scherm.* De assistent maakt of wijzigt niets in TOPdesk.

## Bronnen van de overheid en de EU

<a id="openbesluitvorming"></a>

### OpenBesluitvorming

Bron: Raads- en Statenstukken. Vergaderstukken, moties en amendementen doorzoeken, en aantallen tellen. Details: [openbesluitvorming-ingestion.md](openbesluitvorming-ingestion.md).

**Dit kan**

- *Welke moties over woningbouw zijn er in 2025 ingediend? Geef datum en link.*
- *Hoeveel amendementen waren er per jaar sinds 2022?*

**Dit kan niet**

- *Wat is er gisteravond in de raad gezegd?* Er zitten stukken in, geen live verslag. Een nieuw stuk is pas vindbaar nadat het is gepubliceerd en verwerkt.
- *Welke vergunning is er voor de Markt 1 verleend?* Een verleende vergunning is een bekendmaking, geen raadsstuk. Vraag het aan de officiële bekendmakingen.

<a id="wet--en-regelgeving"></a>

### Wet- en regelgeving

Bron: Basiswettenbestand (wetten.overheid.nl). De geldende tekst van een artikel uit een wet, AMvB of ministeriële regeling, ook op een eerdere datum. Details: [wetten-opzoeken.md](wetten-opzoeken.md).

**Dit kan**

- *Wat zegt artikel 5.1 van de Woo? Geef de letterlijke tekst met link.*
- *Wat is de termijn in artikel 6:7 van de Awb?*
- *Wat zegt artikel 6:162 van het BW?*
- *Hoe luidde artikel 4:17 van de Awb op 1 januari 2015?*

**Dit kan niet**

- *Wat zegt artikel 6 van de AVG?* De AVG en de AI-verordening zijn Europese verordeningen en staan niet in deze bron. De assistent zegt dat en verwijst naar EUR-Lex. De Uitvoeringswet AVG staat er wel in.
- *Mag ik dit Woo-verzoek afwijzen?* Dat is juridisch advies over een concreet geval. De assistent geeft de tekst van de wet; de afweging maak je met een jurist.
- *Wat staat er in het wetsvoorstel dat nu bij de Tweede Kamer ligt?* De bron bevat geldende regels, geen voorstellen. Kamerstukken vind je via de officiële bekendmakingen.

<a id="lokale-regelgeving"></a>

### Lokale regelgeving

Bron: Centrale Voorziening Decentrale Regelgeving (lokaleregelgeving.overheid.nl). De geldende tekst van verordeningen, beleidsregels en mandaatbesluiten van gemeenten, provincies en waterschappen. Details: [lokale-regelgeving.md](lokale-regelgeving.md).

**Dit kan**

- *Wat zegt onze subsidieverordening over voorschotten?*
- *Wat staat er in artikel 2:10 van de APV van Maastricht?*
- *Welke mandaatbesluiten heeft de provincie Limburg?*

**Dit kan niet**

- *Wanneer is de nieuwe APV bekendgemaakt?* Hier staat de geldende tekst, niet het moment van publicatie. Dat staat in de officiële bekendmakingen.
- *Wat regelt het omgevingsplan op dit adres?* Omgevingsplannen en de omgevingsverordening op een locatie staan in het Omgevingsloket.
- *Vergelijk de hondenbelasting van alle Limburgse gemeenten.* De assistent zoekt per vraag bij hooguit vijf organisaties. Vraag het per gemeente, of noem er een paar.

<a id="cbs-statline"></a>

### CBS StatLine

Bron: StatLine, de open databank van het CBS. Officiële cijfers per land, provincie, gemeente, wijk of buurt, door te zetten naar een grafiek of Excel. Details: [cbs-statline.md](cbs-statline.md).

**Dit kan**

- *Hoeveel inwoners hadden Maastricht en Venlo op 1 januari in de laatste vijf jaar? Maak er een lijngrafiek van.*
- *Wat is de gemiddelde verkoopprijs van een koopwoning in Limburg per jaar sinds 2015?*

**Dit kan niet**

- *Hoeveel inwoners heeft Maastricht vandaag?* StatLine heeft cijfers per peildatum, meestal 1 januari. De assistent geeft het laatste cijfer en noemt de datum.
- *Hoeveel bedrijven staan er in mijn straat?* Cijfers gaan niet verder dan de buurt. Gegevens over één bedrijf zoek je bij de KVK.
- *Voorspel het aantal inwoners in 2040.* De assistent geeft alleen cijfers die het CBS heeft gepubliceerd, ook als dat een prognose van het CBS is, en rekent niet zelf door.

<a id="pdok"></a>

### PDOK

Bron: PDOK Locatieserver (Kadaster). Bij een adres of postcode de gemeente, wijk, buurt, het waterschap, het perceel en de coördinaten. Details: [pdok-locaties.md](pdok-locaties.md).

**Dit kan**

- *In welke gemeente, wijk en buurt ligt Limburglaan 10 in Maastricht, en welk waterschap hoort daarbij?*
- *Welk adres hoort bij de coördinaten 50.8514, 5.6910?*
- *Hoe groot is perceel Maastricht A 1234?*

**Dit kan niet**

- *Wie is de eigenaar van Markt 1?* Eigenaren, bewoners, WOZ-waarden en koopsommen zitten niet in deze bron.
- *Hoe lang rijd ik van Venlo naar Maastricht?* Geen routes, reistijden of kaarten.
- *Wat mag ik bouwen op dit perceel?* PDOK zegt waar iets ligt, niet welke regels er gelden. Vraag het aan ruimtelijke plannen of het Omgevingsloket.

<a id="officiele-bekendmakingen"></a>

### Officiële bekendmakingen

Bron: officielebekendmakingen.nl. Gepubliceerde besluiten, vergunningen, regelingen en Kamerstukken zoeken, tellen en lezen. Details: [officiele-bekendmakingen.md](officiele-bekendmakingen.md).

**Dit kan**

- *Welke omgevingsvergunningen rond het Vrijthof heeft Maastricht dit jaar bekendgemaakt?*
- *Hoeveel omgevingsvergunningen maakten de Limburgse gemeenten dit jaar bekend, per gemeente?*
- *Welke Kamerstukken over stikstof zijn er het afgelopen jaar verschenen?*

**Dit kan niet**

- *Geldt deze verordening nu nog?* Een bekendmaking is het besluit van toen. Of de regel nog geldt, staat in lokale regelgeving of wet- en regelgeving.
- *Welke vergunningen heeft de familie Jansen aangevraagd?* De assistent maakt geen overzicht per persoon of adres, en bekendmakingen over personen blijven standaard buiten beeld.
- *Zoek alle bekendmakingen over geldsteun voor isolatie.* De bron zoekt op letterlijke woorden. De assistent vertaalt je vraag naar ambtelijke termen, maar mist wat anders is geformuleerd.

<a id="omgevingsloket-dso"></a>

### Omgevingsloket (DSO)

Bron: Omgevingsloket, de bron achter Regels op de kaart. Welke omgevingsvisies, omgevingsverordeningen en omgevingsplannen er zijn, op naam, bestuurslaag of adres. Details: [omgevingsloket.md](omgevingsloket.md).

**Dit kan**

- *Welke omgevingsdocumenten van de provincie gelden op Limburglaan 10 in Maastricht?*
- *Heeft de provincie Limburg een omgevingsvisie, en wat is de status?*

**Dit kan niet**

- *Heb ik een vergunning nodig voor een dakkapel?* De assistent doet geen vergunningcheck. Die doe je in het Omgevingsloket zelf.
- *Wat zegt artikel 4.2 van het omgevingsplan precies?* Je krijgt een overzicht met links, niet de volledige regeltekst. Open het document via de link.

<a id="rechtspraak"></a>

### Rechtspraak

Bron: Open data van de Rechtspraak. Uitspraken van de Raad van State en andere hoogste bestuursrechters zoeken en lezen, met ECLI en link. Details: [rechtspraak.md](rechtspraak.md).

**Dit kan**

- *Welke uitspraken deed de Raad van State de afgelopen twee jaar over windturbines?*
- *Hoe oordeelde de Raad van State over Woo-verzoeken en dwangsommen?*
- *Vat ECLI:NL:RVS:2026:2289 samen.*

**Dit kan niet**

- *Zoek uitspraken van de rechtbank Limburg.* Alleen de Raad van State, de Centrale Raad van Beroep, het College van Beroep voor het bedrijfsleven en de Hoge Raad.
- *Zoek uitspraken waarin de term bestuurlijke lus ergens in de tekst staat.* De bron heeft geen zoekfunctie op de volledige tekst. De assistent zoekt in de titel en de inhoudsindicatie van de laatste uitspraken. Staan niet alle woorden bij elkaar, dan krijg je uitspraken met een deel van de woorden, en dat staat erbij.
- *Maak ik kans in mijn bezwaarzaak?* Dat is juridisch advies. Een uitspraak gaat over één zaak.

<a id="kvk-handelsregister"></a>

### KVK Handelsregister

Bron: Open dataset van de KVK; met eigen sleutel de KVK API. Bij een KVK-nummer de rechtsvorm, de activiteiten en of de onderneming actief is. Details: [kvk-handelsregister.md](kvk-handelsregister.md).

**Dit kan**

- *Wat is de rechtsvorm van de onderneming met KVK-nummer 17085815, en is die nog actief?*
- *Welke SBI-activiteiten heeft KVK-nummer 17001910?*

**Dit kan niet**

- *Wat is het KVK-nummer van Bakkerij Jansen in Venlo?* Zoeken op naam kan alleen als de organisatie een eigen KVK-sleutel heeft. Zonder sleutel vraagt de assistent om het KVK-nummer.
- *Wie zijn de bestuurders van dit bedrijf?* Gegevens over personen, eigenaren en bestuurders geeft de assistent niet.
- *Zoek tien KVK-nummers achter elkaar op.* De open dataset staat maar enkele verzoeken kort na elkaar toe. Daarna krijg je de melding dat je het later opnieuw moet proberen.
- *Geef de gegevens van deze eenmanszaak.* Eenmanszaken staan niet in de open dataset.

<a id="ruimtelijke-plannen"></a>

### Ruimtelijke plannen

Bron: Ruimtelijke Plannen API van het DSO. Welk bestemmingsplan op een adres geldt, met bestemming, aanduidingen en maatvoering. Details: [ruimtelijke-plannen.md](ruimtelijke-plannen.md).

**Dit kan**

- *Welk bestemmingsplan geldt op Markt 1 in Sittard, en welke bestemming en bouwhoogte staan daarin?*

**Dit kan niet**

- *Mag ik hier een bedrijf aan huis beginnen?* De planregels bepalen wat mag. De assistent geeft de bestemming en de link naar de regels, geen oordeel.
- *Wat staat er in het nieuwe omgevingsplan?* Hier staan de bestemmingsplannen van vóór de Omgevingswet. Het nieuwe deel staat in het Omgevingsloket.

<a id="knmi"></a>

### KNMI

Bron: KNMI Data Platform. Gemeten neerslag, temperatuur, zon en wind per dag, maand of jaar, en klimaatgemiddelden. Details: [knmi.md](knmi.md).

**Dit kan**

- *Hoeveel neerslag viel er in juli 2024 in Maastricht, en hoe verhoudt dat zich tot het gemiddelde van juli over dertig jaar?*

**Dit kan niet**

- *Gaat het morgen regenen?* De bron heeft alleen metingen, geen verwachtingen.
- *Hoeveel regen viel er in mijn straat?* Metingen komen van het dichtstbijzijnde weerstation; de assistent noemt welk station dat is.
- *Hoe warm wordt het in 2050?* Klimaatscenario's zitten niet in deze bron.

<a id="erfgoed"></a>

### Erfgoed

Bron: Rijksdienst voor het Cultureel Erfgoed via PDOK. Of een adres een rijksmonument is of in een beschermd stads- of dorpsgezicht of werelderfgoed ligt. Details: [erfgoed.md](erfgoed.md).

**Dit kan**

- *Is Vrijthof 47 in Maastricht een rijksmonument, en ligt het in een beschermd stadsgezicht?*
- *Welke rijksmonumenten staan er aan het Vrijthof in Maastricht?*

**Dit kan niet**

- *Is dit pand een gemeentelijk monument?* Gemeentelijke en provinciale monumenten staan niet in deze bron. Vraag het de gemeente of de provincie.
- *Heb ik een vergunning nodig om dit monument te verbouwen?* Dat volgt niet uit het register. Doe de vergunningcheck in het Omgevingsloket.

<a id="europese-aanbestedingen-ted"></a>

### Europese aanbestedingen (TED)

Bron: Tenders Electronic Daily van de EU. Aankondigingen en gunningen boven de Europese drempels, op zoekwoord, land, CPV-code, soort, periode en koper. Details: [ted-aanbestedingen.md](ted-aanbestedingen.md).

**Dit kan**

- *Welke provincies hebben de afgelopen twee jaar laadpalen aanbesteed of gegund?*
- *Welke aanbestedingen voor busvervoer heeft de provincie Limburg de afgelopen twee jaar gepubliceerd?*

**Dit kan niet**

- *Welke opdrachten onder de drempel heeft onze gemeente gegund?* Kleinere opdrachten staan alleen op TenderNed of bij de aanbestedende dienst.
- *Voor welk bedrag is deze opdracht gegund?* De assistent geeft titel, koper, datum, soort en link. Het bedrag lees je in de aankondiging zelf.

<a id="register-van-overheidsorganisaties"></a>

### Register van Overheidsorganisaties

Bron: organisaties.overheid.nl. Overheidsorganisaties op naam, afkorting of soort, met adressen en een link naar het register. Details: [overheidsorganisaties.md](overheidsorganisaties.md).

**Dit kan**

- *Wat is het postadres van de RDW?*
- *Welke gemeenten liggen in Limburg?*
- *Wat is het bezoekadres van de Veiligheidsregio Zuid-Limburg?*

**Dit kan niet**

- *Wie is de gemeentesecretaris van Venlo?* Namen en contactgegevens van medewerkers en bestuurders geeft de assistent niet.
- *Wat is het telefoonnummer van het waterschap?* Telefoon, e-mail en website staan op de registerpagina; de assistent geeft de link daarnaartoe.

<a id="algoritmeregister"></a>

### Algoritmeregister

Bron: algoritmes.overheid.nl. Welke algoritmes en AI-systemen overheden hebben geregistreerd, en hoe ze die beschrijven. Details: [algoritmeregister.md](algoritmeregister.md).

**Dit kan**

- *Welke algoritmes heeft de provincie Limburg geregistreerd?*
- *Hoe beschrijft een gemeente de menselijke tussenkomst bij een algoritme voor parkeerhandhaving?*

**Dit kan niet**

- *Gebruikt gemeente X een algoritme voor fraudeopsporing?* Het register is niet volledig. Vindt de assistent niets, dan betekent dat niet dat het algoritme er niet is.
- *Is dit algoritme rechtmatig?* De assistent geeft de registratie, geen oordeel.

<a id="voertuiggegevens-rdw"></a>

### Voertuiggegevens (RDW)

Bron: RDW Open Data. Bij een kenteken het merk, de brandstof, de emissieklasse, de APK-datum en of het voertuig verzekerd is. Details: [rdw-voertuiggegevens.md](rdw-voertuiggegevens.md).

**Dit kan**

- *Welke emissieklasse en brandstof heeft het voertuig met kenteken QQ-555-Q?*
- *Wanneer verloopt de APK van kenteken QQ-555-Q?*

**Dit kan niet**

- *Van wie is deze auto?* De eigenaar, de houder en het adres zijn niet openbaar en zitten niet in deze bron.
- *Mag deze bestelbus de milieuzone in?* De assistent geeft de emissieklasse. Of het mag, bepalen de regels van de gemeente.
- *Welke grijze Volkswagens staan er in Venlo geregistreerd?* Zoeken kan alleen op kenteken.

## Gewone schrijfwijzen

Medewerkers typen een vraag zelden zoals de bron haar schrijft. De tools vangen de gewone schrijfwijzen op:

- **Adressen.** Bij *Limburglaan 10 Maastricht* zet de PDOK Locatieserver *Limburglaan 5B-10* bovenaan. De tools kiezen het adres met precies het gevraagde huisnummer en doen daar zo nodig een tweede, gerichte vraag voor. Bestaat het huisnummer niet, dan staat in het antwoord dat het adres niet precies is gevonden en op welke plek is gezocht. Dit geldt voor PDOK, Erfgoed, Ruimtelijke plannen en het Omgevingsloket.
- **Artikelnummers.** *Artikel 6.7 Awb* vindt artikel 6:7, en *artikel 5:1 Woo* vindt artikel 5.1. Een toevoeging als *eerste lid* of *lid 2 onder a* mag erbij: de assistent haalt het hele artikel op.
- **Burgerlijk Wetboek.** *Artikel 6:162 BW* is artikel 162 in Boek 6. De tool kiest het boek uit het getal voor de dubbele punt.
- **Europese verordeningen.** De AVG, de AI-verordening, de DSA, de Dataverordening en eIDAS staan niet in het Basiswettenbestand. De tool zegt dat en verwijst naar EUR-Lex, in plaats van een artikel uit de Uitvoeringswet AVG terug te geven.
- **Afkortingen van lokale regelingen.** *APV* en *ASV* zoeken ook op de voluit geschreven naam, en de verordening zelf staat boven beleidsregels die haar alleen noemen.
- **Meer zoekwoorden bij Rechtspraak.** Staan niet alle woorden in de titel of inhoudsindicatie van één uitspraak, dan volgen de uitspraken met een deel van de woorden. Het antwoord meldt dat in `verruimd`.
- **Koper bij TED.** De naam van de koper gaat mee in de zoekvraag aan TED, zodat ook oudere aankondigingen van die koper meetellen.

## Zo zijn de voorbeelden gecontroleerd

De voorbeeldvragen zijn op 27 december 2026 als toolaanroep tegen de echte bronnen gedraaid. Niet gecontroleerd zijn de bronnen met een sleutel (Omgevingsloket, Ruimtelijke plannen, KNMI en zoeken op naam bij de KVK) en de bronnen van de eigen organisatie; die voorbeelden volgen de documentatie van de tool. Een taalmodel kiest zelf de tool en de zoekwoorden, dus een antwoord kan per model verschillen. Loopt een voorbeeld in jullie omgeving anders, meld het dan als issue.
