# Anonimiseren: documenten lakken, bijvoorbeeld voor de Woo

Anonimiseren is een eigen toepassing naast de chat. Een gebruiker uploadt een PDF, een Word-document, een e-mail of een afbeelding, krijgt voorstellen voor gegevens die mogelijk niet openbaar kunnen worden, beoordeelt elk voorstel en downloadt een gelakte PDF met een inventarislijst. De app is bedoeld voor openbaarmaking onder de Wet open overheid (Woo), maar werkt voor elk document dat je zonder persoonsgegevens wilt delen.

De app staat standaard **uit** en heeft een eigen container nodig, de detectieservice. Zie [In gebruik nemen](#in-gebruik-nemen).

Drie uitgangspunten:

- **De mens beslist.** De app stelt voor, de gebruiker beslist per passage. Zolang er voorstellen openstaan, maakt de app geen gelakte PDF.
- **Gelakt is echt weg.** De tekst onder een balk staat niet meer in het bestand. Er wordt geen zwart vlak over bestaande tekst gelegd.
- **De gegevens blijven binnen de eigen omgeving.** De herkenning draait in een container zonder verbinding naar buiten. Er gaat alleen tekst naar een taalmodel als de beheerder dat bewust aanzet.

## Aan de slag

1. **Upload een of meer bestanden.** Sleep ze naar het vlak of kies ze. Dat kan een PDF zijn of een afbeelding (PNG, JPG, TIFF, BMP of WebP), bijvoorbeeld een scan, een foto van een brief of een schermafbeelding van een chatgesprek. Een afbeelding wordt eerst een PDF, met één pagina per afbeelding; een TIFF met meer pagina's blijft compleet. Een Word-document (docx, doc, odt of rtf) wordt ook eerst een PDF; lees daarover *Word-documenten* hieronder. Een opgeslagen e-mail (`.eml`, of `.msg` uit Outlook) wordt een PDF met de kopregels, de tekst en daarachter de bijlagen; lees daarover *E-mails* hieronder.
2. **Wacht op de voorstellen.** De app zoekt namen, adressen en postcodes, telefoonnummers, e-mailadressen, BSN's, rekeningnummers, kentekens, geboortedatums en persoonlijke nummers zoals een paspoortnummer. Je mag de pagina sluiten; het document staat onder *Mijn documenten*.
3. **Beoordeel elk voorstel.** Rechts staat de lijst, links het document. Kies per voorstel *Lakken* of *Niet lakken* en zo nodig een andere weigergrond. Een klik op een gemarkeerd vlak in het document wisselt ook. Met *Ook de andere … keer* geldt je beslissing voor dezelfde naam op alle plaatsen. Met de toetsen **L** en **N** beslis je over de gekozen passage en ga je door naar de volgende.
4. **Lak zelf wat de app niet zag.** Sleep met de muis een vlak over de pagina, bijvoorbeeld over een handtekening of een foto. Of typ een naam of woord bij *Zelf lakken* en kies *Lak overal*: de app lakt het op elke plaats in het document.
   Meer hulpmiddelen in het beoordeelscherm: met *Hele pagina lakken* boven een pagina lak je die pagina in één keer; met de knoppen − en + boven de pagina's zoom je uit en in tot 200 procent; en met het vinkje *Beslis open voorstellen met dezelfde tekst in één keer* geldt je keuze voor een naam of nummer meteen voor alle open plekken met precies dezelfde tekst in dit document. De app meldt hoeveel plekken dat waren; zet het vinkje uit als je elke plek apart wilt beoordelen.
   **Zoeken met een patroon.** Kies bij *Zoek op* een *Eigen patroon* voor gegevens die steeds anders zijn maar dezelfde vorm hebben, zoals zaaknummers. `#` staat voor een cijfer, `@` voor een letter en `*` voor een stuk van een woord; de rest typ je zoals het er staat. `Z-####-######` vindt elk zaaknummer van die vorm, `factuur ######` elk factuurnummer van zes cijfers. Er zijn ook kant-en-klare zoekopdrachten voor bedragen in euro's, datums en getallen van zes of meer cijfers. Wat een patroon vindt, komt als open voorstel in de lijst en wordt dus niet vanzelf gelakt: een patroon vindt soms meer dan je bedoelt.
   **Ongedaan maken.** Met *Ongedaan maken* of Ctrl+Z neem je je laatste stap terug: een beslissing, een beslissing over veel passages tegelijk, een zoekactie of een getekend vlak. De app onthoudt de laatste vijftig stappen zolang je het document open hebt.
   **Legenda.** Rechts staat welke weigergronden je hebt gebruikt en hoe vaak. Dezelfde legenda komt als laatste pagina in de gelakte PDF, zodat de lezer de codes in de vlakken kan thuisbrengen. Een beheerder kan die pagina uitzetten.
5. **Download de gelakte PDF.** De app controleert het bestand eerst zelf (zie [De eindcontrole na elke export](#de-eindcontrole-na-elke-export)); vindt ze een gelakte naam die elders nog leesbaar is, dan staat die plek als nieuw voorstel in de lijst. Met *Controlerapport* bewaar je de uitslag bij het dossier. Lees het bestand daarna zelf na voordat je het openbaar maakt.
6. **Download de inventarislijst.** *Verantwoording (CSV)* geeft per pagina de gebruikte weigergronden van dit document. *Inventarislijst downloaden* in de zijbalk geeft één regel per document, voor bij het besluit.
7. **Verwijder het document** als je klaar bent.

Op een telefoon of tablet kun je voorstellen beoordelen en zoeken. Een vlak slepen kan alleen met een muis.

## Een tweede beoordelaar laten meelezen

Bij een Woo-besluit kijkt vaak een tweede persoon mee voordat stukken openbaar worden. Documenten in de app zijn alleen zichtbaar voor de gebruiker die ze heeft geüpload; een collega kan er niet in. Voor het meelezen is er daarom het **controle-exemplaar**: een PDF van het hele document waarin niets is weggelakt, maar elke beslissing zichtbaar is.

- Wat gelakt gaat worden is geel gemarkeerd, met de weigergrond erboven.
- Wat de gebruiker bewust niet lakt, heeft een groene rand met *niet lakken*.
- Voorstellen die nog open staan, hebben een rode rand met *open*.
- Boven elke pagina staat in een rode balk dat het een controle-exemplaar is dat niet openbaar gemaakt mag worden.

De gebruiker downloadt het met de knop *Controle-exemplaar*, ook als nog niet alles is beoordeeld, en deelt het intern op de manier die de organisatie voor vertrouwelijke stukken gebruikt. De tweede beoordelaar geeft opmerkingen terug; de eerste verwerkt ze in de app en downloadt daarna de gelakte PDF. Het controle-exemplaar bevat alle persoonsgegevens en is dus net zo vertrouwelijk als het origineel. De app legt niet vast wie het tweede paar ogen was; noteer dat waar je organisatie het besluit vastlegt.

## Wat de app wel en niet herkent

| Soort gegeven | Standaard weigergrond | Herkend door |
|---|---|---|
| Naam van een persoon | 5.1.2.e | detectieservice |
| Adres of postcode | 5.1.2.e | detectieservice |
| Telefoonnummer | 5.1.2.e | detectieservice |
| E-mailadres | 5.1.2.e | detectieservice |
| BSN (met controle op de elfproef) | 5.1.1.e | detectieservice |
| Rekeningnummer (IBAN, met controlegetal) | 5.1.2.e | detectieservice |
| Kenteken | 5.1.2.e | detectieservice |
| Geboortedatum (na "geboren op" of "geboortedatum") | 5.1.2.e | detectieservice |
| Persoonlijk nummer, als de tekst zegt wat het is: paspoort-, rijbewijs-, identiteitskaart-, V-, personeels-, patiënt-, cliënt-, klant-, relatie-, polis-, leerling- of studentnummer | 5.1.2.e | detectieservice |
| Bijzonder persoonsgegeven, zoals gezondheid | 5.1.1.d | alleen met het taalmodel |
| Vertrouwelijk bedrijfsgegeven | 5.1.1.c | alleen met het taalmodel |
| Persoonlijke beleidsopvatting | 5.2.1 | alleen met het taalmodel |

De herkenning is een hulpmiddel en is nooit volledig. Reken op het volgende:

- **Gemist:** namen in een handtekening, stempel, foto of andere afbeelding; ongebruikelijke namen en bijnamen; een functie of omschrijving waaraan iemand te herkennen is; handschrift en slecht leesbare scans; een naam die helemaal in kleine letters is geschreven; een e-mailadres dat in woorden is uitgeschreven ("jan punt jansen at ..."). Ook een geboorteplaats, een IP-adres, een accountnaam op sociale media, een kadastraal perceel en een nummer waar niet bij staat wat het is, stelt de app niet voor.
- **Te veel:** een bedrijfsnaam met een achternaam erin, of een naam die doorloopt in de woorden erna. Wijs zo'n voorstel af en lak de naam zelf met *Lak overal*.
- **Verborgen tekst** (wit op wit, onder een zwart vlak of buiten de pagina) ziet een lezer niet, maar is wel te kopiëren. De app meldt zulke pagina's, doet er gewoon voorstellen voor en neemt de verborgen tekst niet over in de gelakte PDF: zo'n pagina wordt altijd opnieuw opgebouwd uit een afbeelding. Tekst die onder een foto of andere afbeelding ligt, herkent de app niet als verborgen; kies bij twijfel de uitvoer *alle pagina's als afbeelding*.
- **Formulieren en aantekeningen in een PDF.** Wat in een invulveld van een PDF-formulier is getypt, en een stempel, tekstvak of markering die iemand op de pagina heeft gezet, maakt de app bij het inlezen onderdeel van de pagina. Je ziet het daardoor in de voorvertoning, de app doet er voorstellen voor en het staat (gelakt of niet) in het resultaat. De gebruiker krijgt daar een melding over. De tekst van een opmerking die pas verschijnt als je op het pictogram klikt, koppelingen, bijlagen, bladwijzers, scripts en de documenteigenschappen (auteur, titel) komen nooit in de gelakte PDF.
- **Gescande pagina's en afbeeldingen** leest de app met tekstherkenning (OCR, Tesseract), in de detectieservice zelf. Dat geldt voor een pagina zonder tekst en voor afbeeldingen op een pagina met tekst, zoals een ingeplakte schermafdruk. Een scan die een kwartslag gedraaid of op zijn kop staat, wordt ook gelezen. De app meldt bij het document en bij de pagina dat er tekstherkenning is gebruikt. Reken op fouten bij handschrift, stempels, vage kopieën en kleine letters: lees zulke pagina's zelf na en lak met de hand wat ontbreekt. In de gelakte PDF blijven de herkende, niet-gelakte woorden van een gelakte scanpagina doorzoekbaar. Een lange scan kost tijd: reken op één tot enkele seconden per pagina. Staat tekstherkenning uit of is Tesseract niet geïnstalleerd, dan doet de app op scans geen voorstellen en meldt hij dat.
- **Word-documenten** zet de detectieservice met LibreOffice om naar PDF. Wat een lezer van het Word-bestand kan zien, staat daarna op de pagina, zodat de gebruiker het beoordeelt: opmerkingen staan in de kantlijn en bijgehouden wijzigingen (doorgehaalde en ingevoegde tekst) blijven zichtbaar. Tekst die in Word als verborgen is opgemaakt, komt niet in de PDF en dus ook niet in het gelakte document. De indeling kan iets afwijken van Word, bijvoorbeeld bij een lettertype dat in de service ontbreekt. De gebruiker krijgt daar een melding over. LibreOffice start voor elk document opnieuw, met macro's uit en zonder koppelingen naar andere bestanden of adressen te volgen; een document met een wachtwoord wordt geweigerd.
- **E-mails** (`.eml`, en `.msg` zoals Outlook ze opslaat of naar een map sleept) zet de detectieservice zelf om naar PDF. Bovenaan staan afzender, geadresseerden (ook Cc en Bcc), datum, onderwerp en de lijst met bijlagen; daaronder de tekst van het bericht. De opmaak van het bericht wordt niet overgenomen en van een bericht in HTML blijft de leesbare tekst over, met het adres achter elke koppeling erbij. Afbeeldingen en opmaak waarnaar het bericht op internet verwijst, worden niet opgehaald. Bijlagen die de app kan lezen (PDF, afbeelding, Word, een meegestuurde e-mail) staan achter het bericht, elk na een tussenblad met de bestandsnaam. Bij een bijlage die de app niet kan lezen, zoals Excel of een bestand met wachtwoord, staat in de lijst *niet opgenomen* met de reden; die beoordeelt de gebruiker apart.
- **Namen die openbaar blijven.** Namen van bestuurders en van medewerkers die uit hoofde van hun functie in de openbaarheid treden, worden doorgaans niet gelakt. De beheerder zet die namen op de lijst *Namen en woorden die standaard leesbaar blijven*. Een voorstel met zo'n naam staat dan klaar als *Niet lakken*; de gebruiker kan dat per document wijzigen.

## Weigergronden

De gebruiker kiest per passage een grond uit de artikelen 5.1 en 5.2 van de Woo. De code staat in de balk (uit te zetten) en in de inventarislijst.

| Code | Grond |
|---|---|
| 5.1.1.a | Eenheid van de Kroon |
| 5.1.1.b | Veiligheid van de Staat |
| 5.1.1.c | Vertrouwelijk verstrekte bedrijfs- en fabricagegegevens |
| 5.1.1.d | Bijzondere persoonsgegevens |
| 5.1.1.e | Identificatienummers, zoals het BSN |
| 5.1.2.a | Internationale betrekkingen |
| 5.1.2.b | Economische of financiële belangen van de overheid |
| 5.1.2.c | Opsporing en vervolging van strafbare feiten |
| 5.1.2.d | Inspectie, controle en toezicht |
| 5.1.2.e | Eerbiediging van de persoonlijke levenssfeer |
| 5.1.2.f | Concurrentiegevoelige bedrijfs- en fabricagegegevens |
| 5.1.2.g | Bescherming van het milieu |
| 5.1.2.h | Beveiliging van personen en bedrijven |
| 5.1.2.i | Goed functioneren van de overheid |
| 5.1.4 | Eerste kennisneming door de geadresseerde |
| 5.1.5 | Onevenredige benadeling |
| 5.2.1 | Persoonlijke beleidsopvattingen |
| buiten verzoek | Valt buiten het verzoek |

De app kiest een grond als voorstel. Of een grond terecht is en of het belang zwaarder weegt dan openbaarheid, is een juridische afweging van de behandelaar. De app doet die afweging niet.

## Hoe het lakken werkt

- Een pagina waarop iets gelakt wordt, tekent de detectieservice opnieuw als afbeelding. De balken worden in die afbeelding getekend en de pagina wordt uit de afbeelding opgebouwd. De oorspronkelijke tekst, lettertypen en lagen van die pagina komen niet in het nieuwe bestand.
- Een gelakte pagina met alleen getypte tekst in zwart-wit wordt opgeslagen in zestien grijstinten. Voor het oog is dat gelijk aan het origineel en het bestand wordt er ongeveer veertig procent kleiner van. Een scan, een pagina met een foto of tekening en een pagina in kleur houden al hun tinten.
- De tekst die niet gelakt is, komt als onzichtbare tekstlaag terug. De pagina blijft daardoor doorzoekbaar en leesbaar voor een schermlezer.
- Pagina's zonder lakwerk blijven standaard ongewijzigd en scherp. Opmerkingen, formuliervelden en miniaturen op die pagina's worden verwijderd. Met de instelling *Alle pagina's als afbeelding* wordt elke pagina opnieuw opgebouwd.
- Is er iets gelakt, dan krijgt het bestand een slotpagina met de legenda: per gebruikte weigergrond de code, de omschrijving met het wetsartikel en het aantal gelakte passages. De pagina bevat geen tekst uit het document.
- Het nieuwe bestand is een nieuw document. Auteur, titel, bewerkingsgeschiedenis, bladwijzers en bijlagen van het origineel komen niet mee.
- Na het maken leest de service het resultaat terug en doet de eindcontrole die hieronder staat. Slaagt die niet, dan krijgt de gebruiker geen bestand.

De inventarislijst en de verantwoording bevatten nooit de gelakte tekst zelf. Het zijn CSV-bestanden die Excel direct opent.

## De eindcontrole na elke export

Lakken gaat in de praktijk op een paar bekende manieren mis: een zwart vlak dat over de tekst heen ligt terwijl de tekst er nog onder staat, een naam die in de eigenschappen of in een opmerking is blijven staan, of een naam die op pagina 3 is gelakt en op pagina 12 niet. Daarom vertrouwt de app het eigen lakwerk niet. Elk gelakt bestand wordt na het maken teruggelezen zoals een buitenstaander het zou lezen. Pas als alle onderdelen slagen, krijgt de gebruiker het bestand.

| Onderdeel | Wat er gebeurt | Vangt bijvoorbeeld |
|---|---|---|
| Tekst in het bestand | Alle tekst wordt uit het gelakte bestand gehaald en doorzocht op elke gelakte waarde. Er wordt gezocht zonder op spaties, streepjes, hoofdletters en regeleinden te letten. Ook de tekst onder een met de hand getekend vlak telt als gelakte waarde. Verder mag er onder geen enkel vlak nog een teken staan. | Een naam die gespatieerd, in hoofdletters of afgebroken over twee regels elders staat |
| Beeld van de pagina's | Gelakte pagina's en scans worden als afbeelding opnieuw gelezen met tekstherkenning en op dezelfde waarden doorzocht. | Een naam in een foto, stempel of schermafdruk |
| Ruwe inhoud van het bestand | De bytes van het bestand worden doorzocht, ook de ingepakte onderdelen en tekst die hexadecimaal of met codes is geschreven. | Een restant dat geen enkele pagina meer toont |
| Alles wat geen pagina is | Het bestand mag alleen pagina's bevatten. | Eigenschappen (auteur, titel, XMP), bijlagen, opmerkingen, formuliervelden, scripts, lagen, miniaturen, bladwijzers en een eerdere versie van het bestand |
| De gelakte vlakken zelf | Elk vlak wordt in het beeld nagemeten tegen een vlak zoals het hoort te zijn. Een gelakte pagina moet uit één afbeelding bestaan, met alleen onzichtbare tekst erbij. | Een vlak dat over leesbare inhoud heen ligt, een vlak dat niet dicht is |

Wat de gebruiker ziet:

- Slaagt de controle, dan staat boven het document het blok *Eindcontrole geslaagd* met per onderdeel de uitslag. Met de knop **Controlerapport** downloadt de gebruiker die uitslag als tekstbestand, met de datum, het aantal gelakte passages en de SHA-256 van het gelakte bestand. Daarmee is later vast te stellen dat een gepubliceerd bestand hetzelfde is als het bestand dat is gecontroleerd. Het rapport bevat geen tekst uit het document.
- Staat een gelakte waarde ergens anders nog leesbaar, dan krijgt de gebruiker geen bestand. Elke plek komt als nieuw voorstel in de lijst, met de bron *Eindcontrole*. De gebruiker kiest per plek *Lakken* of *Niet lakken* en downloadt opnieuw. Een plek waar bewust *Niet lakken* is gekozen, houdt de volgende controle niet meer tegen; het rapport telt die plekken wel.
- Faalt een ander onderdeel, dan is er iets mis met het lakken zelf. De gebruiker krijgt geen bestand en de melding verwijst naar de beheerder. In het blok staat welk onderdeel niet klopt.
- Verandert de gebruiker na de controle nog iets, dan vervalt de uitslag. De volgende download wordt opnieuw gecontroleerd.

Grenzen van de controle:

- De controle stelt vast dat wat gelakt is ook echt weg is. Ze zegt niet of alles wat gelakt had moeten worden ook gelakt is; dat blijft het oordeel van de behandelaar.
- Een waarde van één of twee tekens en een getal van minder dan vijf cijfers worden niet elders gezocht, omdat ze te vaak toevallig voorkomen. Hetzelfde geldt voor een vlak dat groter is dan een vijfde van de pagina. Het rapport noemt het aantal.
- De controle zoekt de hele gelakte waarde. Is *J. Jansen* gelakt, dan vindt ze *Jansen* zonder voorletter niet. Gebruik daarvoor *Lak overal*.
- De controle kost tijd: het downloaden van een gelakte PDF duurt er ongeveer twee keer zo lang door. Gemeten op een document van 520 pagina's met 6.240 gelakte passages: 127 seconden in plaats van 68.
- Tekstherkenning kost ongeveer een seconde per pagina en is daarom begrensd op een aantal pagina's per bestand (instelling hieronder). Het rapport meldt hoeveel pagina's niet als beeld zijn teruggelezen. Staat tekstherkenning uit, dan vervalt alleen dit onderdeel.

De valkuilen waartegen de controle is getest staan als testset in `tests/anonimiseren/test_final_check.py`: elk geval is een bestand dat gelakt lijkt en het niet is.

## Verwijzing vanuit de chat

De app is geen tool van de orkestrator. Lakken vraagt een mens die elk voorstel beoordeelt, en het ongelakte document hoort niet in een gesprek met een taalmodel. Vraagt iemand in de chat om een document te lakken of te anonimiseren, dan verwijst de orkestrator daarom naar de app, met een link (`/anonimiseren/`) en de plek in het Apps-menu. De orkestrator vraagt niet om het document in de chat te zetten en lakt zelf niets. Algemene vragen over de Woo of over weigergronden beantwoordt hij gewoon.

Technisch is dit een korte instructie die per verzoek achter de masterprompt wordt gezet, ook achter een eigen prompt van de organisatie. Ze komt er alleen bij als de app aan staat en de instelling *Laat de orkestrator in de chat naar deze app verwijzen* aan staat. De editor van de masterprompt toont de instructie niet; de tekst staat in `services/admin-overlay/admin/lib/orchestrator-app-hints.js`. Een wijziging van de instelling werkt vanaf het volgende verzoek, zonder workflowimport of herstart.

## Privacy en gegevensstromen

- **Detectieservice.** De container `govchat-anonimiseren` krijgt de PDF van de adminservice, geeft het antwoord terug en bewaart niets. Hij heeft geen volume, een alleen-lezen bestandssysteem, geen gepubliceerde poort en zit op een intern netwerk zonder route naar buiten. De herkenning gebruikt regels en Nederlandse namenlijsten, geen taalmodel.
- **Opslag.** Het ongelakte document, de pagina-afbeeldingen, de voorstellen en de beslissingen staan in de datamap van de adminservice (`private/anonimiseren/` en `anonimiseren-state.json`), alleen leesbaar voor de service. Ze worden na de bewaartermijn verwijderd, standaard na 14 dagen, of eerder als de gebruiker het document verwijdert. Neem deze map op in het beleid voor back-ups en schijfversleuteling: hij bevat de gegevens die juist niet openbaar mogen worden.
- **Wie ziet wat.** Alleen de gebruiker zelf ziet zijn documenten. De beheerder ziet in het adminpaneel alleen hoeveel documenten er staan.
- **Browser.** Het document en de voorstellen staan niet in de opslag van de browser. Alleen de stand van de zijbalk en licht of donker worden daar onthouden.
- **Taalmodel, alleen als het aanstaat.** Met *Laat het taalmodel meelezen* gaat de tekst van het document per pagina via LiteLLM naar het ingestelde model. Dat is hetzelfde pad als de chat, maar het gaat hier om ongelakte stukken. Zet dit alleen aan als het model en de aanbieder daarvoor zijn goedgekeurd. Het model levert alleen citaten; de detectieservice moet elk citaat letterlijk op de pagina terugvinden, anders vervalt het. Een opdracht die in een document staat, wordt niet uitgevoerd.
- **Logboek.** In het logboek van de adminservice en van de detectieservice staat geen inhoud van documenten.

## In gebruik nemen

1. Start de stack met de extra Compose-file, zodat de detectieservice wordt gebouwd en gestart:

   ```sh
   docker compose --env-file .env -f docker-compose.yml -f docker-compose.anonimiseren.yml --profile admin-overlay up -d --build
   ```

   De eerste build duurt enkele minuten, omdat de namenlijsten dan worden voorbereid.
2. Open **GovChat Admin → Anonimiseren**. Bovenaan staat of de detectieservice bereikbaar is.
3. Vul de lijst *Namen en woorden die standaard leesbaar blijven* en zet *Anonimiseren is beschikbaar voor gebruikers* aan. Of zet `ANONIMISEREN_ENABLED=true` in `.env`.
4. Zodra de app aanstaat, verschijnt de tegel **Anonimiseren** vanzelf in het appmenu. Zet je de app uit, dan verdwijnt de tegel weer. De app is ook direct te openen op **/anonimiseren/**.
5. Wil je de app alleen voor bijvoorbeeld de Woo-coördinatoren openzetten, kies dan in **GovChat Admin → Toegang** de groepen of gebruikers bij `anonimiseren`. Anderen zien de tegel dan niet en krijgen geen toegang tot de pagina en de API. Zie [Toegang tot apps](toegang-tot-apps.md).
6. Test met een document zonder echte gegevens. Het script `tests/anonimiseren/make_sample_pdf.py` maakt een voorbeeld met verzonnen gegevens.

De reverse proxy laat uploads tot 50 MB door op `/govchat-api/anonimiseren/documents`. De ingestelde limiet in de app is standaard 25 MB.

## Instellingen

Elke instelling heeft een omgevingsvariabele als standaard. Wat een beheerder opslaat in **GovChat Admin → Anonimiseren** gaat vóór de omgevingsvariabele en werkt direct, zonder herstart. De pagina laat per instelling zien waar de huidige waarde vandaan komt. Met *Serverwaarde gebruiken* of *Alles terug naar de serverinstellingen* vervalt de keuze uit het paneel weer.

| Instelling in het paneel | Omgevingsvariabele | Standaard | Toegestaan |
|---|---|---|---|
| Anonimiseren is beschikbaar voor gebruikers | `ANONIMISEREN_ENABLED` | `false` | `true` of `false` |
| Laat de orkestrator in de chat naar deze app verwijzen | `ANONIMISEREN_ORCHESTRATOR_HINT` | `true` | `true` of `false`; werkt alleen als de app aan staat |
| Bied in de chat de schakelaar “Persoonsgegevens verbergen” aan | `ANONIMISEREN_CHAT_MASK_ENABLED` | `false` | `true` of `false`; werkt los van de app, zie [persoonsgegevens verbergen in de chat](persoonsgegevens-verbergen.md) |
| De schakelaar staat bij gebruikers standaard aan | `ANONIMISEREN_CHAT_MASK_DEFAULT_ON` | `true` | `true` of `false` |
| Altijd aan: gebruikers kunnen de schakelaar niet uitzetten | `ANONIMISEREN_CHAT_MASK_ALWAYS_ON` | `false` | `true` of `false` |
| Gegevens waarvoor de app voorstellen doet | `ANONIMISEREN_DETECT_KINDS` | `naam,adres,telefoon,email,bsn,iban,kenteken,geboortedatum,nummer` | minstens één van deze soorten |
| Namen en woorden die standaard leesbaar blijven | `ANONIMISEREN_KEEP_TERMS` | `[]` | JSON-lijst, hooguit 500 namen of woorden |
| Lees gescande pagina's en tekst in afbeeldingen (tekstherkenning) | `ANONIMISEREN_OCR_ENABLED` | `true` | `true` of `false` |
| Talen voor tekstherkenning | `ANONIMISEREN_OCR_LANGUAGES` | `nld+eng` | Tesseract-codes met een plus ertussen, bijvoorbeeld `nld+eng+deu` |
| Sta Word-documenten toe (docx, doc, odt, rtf) | `ANONIMISEREN_OFFICE_ENABLED` | `true` | `true` of `false` |
| Laat het taalmodel meelezen | `ANONIMISEREN_LLM_ENABLED` | `false` | `true` of `false` |
| Model (naam in LiteLLM) | `ANONIMISEREN_MODEL` | `govchat-default` | een alias uit de LiteLLM-configuratie |
| Opbouw van de gelakte PDF | `ANONIMISEREN_OUTPUT_MODE` | `hybride` | `hybride` (alleen gelakte pagina's als afbeelding) of `beeld` (alle pagina's) |
| Scherpte van gelakte pagina's (dpi) | `ANONIMISEREN_OUTPUT_DPI` | `200` | 100 tot 300 |
| Uiterlijk van de balk | `ANONIMISEREN_BAR_STYLE` | `zwart` | `zwart` of `wit` (witte balk met rand) |
| Zet de weigergrond in de balk | `ANONIMISEREN_SHOW_GROUND` | `true` | `true` of `false` |
| Voeg een legenda toe als laatste pagina | `ANONIMISEREN_LEGEND_PAGE` | `true` | `true` of `false` |
| Eindcontrole: aantal pagina's dat ook als beeld wordt teruggelezen | `ANONIMISEREN_FINAL_CHECK_OCR_PAGES` | `20` | 0 tot 1000; 0 slaat alleen dit onderdeel over |
| Maximale bestandsgrootte (bytes) | `ANONIMISEREN_MAX_UPLOAD_BYTES` | `26214400` (25 MB) | 1024 tot 52428800 |
| Maximaal aantal pagina's per document | `ANONIMISEREN_MAX_PAGES` | `200` | 1 tot 1000 |
| Documenten tegelijk in verwerking | `ANONIMISEREN_CONCURRENCY` | `2` | 1 tot 8 |
| Wachttijd per aanroep (milliseconden) | `ANONIMISEREN_TIMEOUT_MS` | `120000` | 5000 tot 600000 |
| Bewaartermijn van documenten (dagen) | `ANONIMISEREN_RETENTION_DAYS` | `14` | 1 tot 365 |
| Maximaal aantal bewaarde documenten per gebruiker | `ANONIMISEREN_HISTORY_LIMIT` | `25` | 1 tot 200 |

**Een pakket van veel documenten.** Een gebruiker kan veel bestanden tegelijk kiezen of slepen. Per gebruiker staan er hooguit vijf documenten tegelijk in de wachtrij; de pagina uploadt de rest vanzelf zodra er een klaar is, zolang de pagina open blijft. Het *maximaal aantal bewaarde documenten per gebruiker* begrenst hoe groot een pakket kan zijn: zet het hoger (tot 200) als je organisatie grotere Woo-verzoeken behandelt. Ter indicatie, gemeten op een ontwikkelmachine zonder taalmodel: 50 documenten met samen 343 pagina's zijn in ongeveer 20 seconden doorzocht, één document van 520 pagina's in ongeveer 25 seconden. Het maken van de gelakte PDF van dat document duurde ruim een minuut en gaf een bestand van 96 MB, omdat elke gelakte pagina een afbeelding wordt; een lagere *scherpte van gelakte pagina's* maakt het bestand kleiner.

Bij een ongeldige waarde in een omgevingsvariabele start de adminservice niet en noemt het logboek de variabele. Een lege waarde betekent de ingebouwde standaard. De keuzes uit het paneel staan in `private/anonimiseren-settings.json` in de datamap van de adminservice.

Vier waarden zijn alleen via de omgeving in te stellen, omdat het adressen en sleutels zijn. Ze staan niet in het paneel en niet in de repository:

| Omgevingsvariabele | Betekenis | Leeg betekent |
|---|---|---|
| `ANONIMISEREN_SERVICE_URL` | adres van de detectieservice | de container `govchat-anonimiseren` |
| `ANONIMISEREN_SERVICE_TOKEN` | gedeeld geheim tussen adminservice en detectieservice; met een waarde weigert de service aanroepen zonder dit token | geen token; het interne netwerk is de afscherming |
| `ANONIMISEREN_LITELLM_URL` | adres van LiteLLM voor de extra controle | `LITELLM_URL` |
| `ANONIMISEREN_LITELLM_API_KEY` | sleutel voor LiteLLM | `LITELLM_API_KEY` |

## Gebruikte open-sourceonderdelen en keuzes

| Onderdeel | Waarvoor | Licentie |
|---|---|---|
| [Deduce](https://github.com/vmenger/deduce) (UMC Utrecht) | herkenning van Nederlandse namen, adressen, telefoonnummers, e-mailadressen en BSN met regels en namenlijsten | LGPL-3.0-or-later |
| [pypdfium2](https://github.com/pypdfium2-team/pypdfium2) (PDFium) | tekst met posities lezen en pagina's tekenen | Apache-2.0 of BSD-3-Clause |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) met de Nederlandse en Engelse taalbestanden | tekstherkenning op scans en afbeeldingen, als apart programma in dezelfde container | Apache-2.0 |
| [LibreOffice](https://www.libreoffice.org/) Writer, met de lettertypen Liberation, Carlito, Caladea en DejaVu | Word-documenten omzetten naar PDF, als apart programma in dezelfde container. Weglaten kan bij het bouwen met `--build-arg OFFICE_DOCUMENTS=false` | MPL-2.0; lettertypen SIL OFL 1.1 |
| [olefile](https://github.com/decalage2/olefile) | Outlook-berichten (`.msg`) openen | BSD-2-Clause |
| [ReportLab](https://www.reportlab.com/opensource/), [pypdf](https://github.com/py-pdf/pypdf), [Pillow](https://python-pillow.org/) | de gelakte PDF opbouwen | BSD, BSD, MIT-CMU |

Bekeken en niet gekozen:

- **Microsoft Presidio met spaCy.** Presidio is een goed raamwerk, maar leunt voor Nederlandse namen op het spaCy-model. In een proef met Nederlandse voorbeeldzinnen miste het middelgrote model namen en knipte het namen verkeerd af; het grote model deed het beter maar is ruim 600 MB. Deduce is voor Nederlands gemaakt, is klein, heeft geen GPU of taalmodel nodig en geeft voor dezelfde tekst steeds hetzelfde resultaat, wat uitlegbaar is.
- **PyMuPDF** kan tekst rechtstreeks uit een PDF verwijderen en houdt de pagina scherp. De licentie is AGPL-3.0, wat verplichtingen meebrengt voor organisaties die de service aanpassen. Opnieuw opbouwen uit een afbeelding heeft die licentievraag niet en laat per constructie niets achter.
- **Alleen een taalmodel gebruiken.** Dan zou elk ongelakt document naar een model moeten. Daarom is het taalmodel een aanvulling die standaard uitstaat.

## Beperkingen en vervolg

- PDF, Word (docx, doc, odt, rtf), e-mail (eml, msg) en afbeeldingen (PNG, JPG, TIFF, BMP, WebP). Excel en PowerPoint moet de gebruiker eerst als PDF opslaan. Foto's in HEIC (de standaard van een iPhone) zet je eerst om naar JPG.
- Van een geüploade afbeelding bewaart de app alleen de PDF die ervan is gemaakt. Gegevens die in het afbeeldingsbestand zaten, zoals camera, locatie en maker, komen daar niet in mee. Een foto wordt opgeslagen als JPEG en is daardoor iets minder scherp dan het origineel.
- Outlook-berichten (`.msg`) kennen veel varianten. Het lezen is getest met zelfgemaakte berichten en met het voorbeeld uit de specificatie van Microsoft, niet met elke versie van Outlook. Vergelijk bij de eerste berichten de PDF met het bericht in Outlook. De datum staat erbij in Nederlandse tijd.
- Tekstherkenning leest geen handschrift en maakt fouten op slechte scans; die pagina's lees je zelf na.
- Een gelakte pagina is een afbeelding met een tekstlaag. Koppen, tabellen en leesvolgorde zijn daarin niet gemarkeerd, zoals de toegankelijkheidseisen voor overheidsdocumenten wel vragen.
- Elk document staat op zichzelf. Een dossier met een doorlopende nummering en één besluit per dossier is er nog niet; de inventarislijst bevat alle documenten uit *Mijn documenten*.
- Er is geen lijst voor intern gebruik waarin de gelakte tekst naast de grond staat.

## Testen zonder draaiende stack

```sh
# Kern, instellingen, service en routes (met een nagebootste detectieservice)
NODE_PATH=services/admin-overlay/admin/node_modules node --test tests/anonimiseren/*.test.js tests/overlay/anonimiseren.test.js

# Detectieservice: herkenning, lakken en de controle achteraf, op verzonnen documenten
pip install -r services/anonimiseren/requirements-test.txt
pytest tests/anonimiseren
```

`tests/anonimiseren/ux-demo-server.cjs` start de echte pagina en routes op een lokaal adres, met een nagebootst taalmodel. Met `ANONIMISEREN_SERVICE_URL` gebruikt de demo een lokaal gestarte detectieservice, zodat de pagina's en de gelakte PDF echt zijn. `tests/overlay/anonimiseren-smoke.cjs` doorloopt daarmee de hele werkwijze in een browser.
