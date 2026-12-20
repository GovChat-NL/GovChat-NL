# Persoonsgegevens verbergen in de chat

Een medewerker wil een brief laten herschrijven of een mail laten samenvatten, maar de tekst bevat namen, adressen en nummers van inwoners. Met de schakelaar **Persoonsgegevens verbergen** boven het invoerveld van de chat gaan die gegevens niet naar het taalmodel. De browser vervangt ze vlak voor het versturen door placeholders zoals `[PERSOON_1]` en `[EMAIL_1]`, en zet de echte waarden terug in alles wat de gebruiker daarna ziet.

De functie staat standaard **uit**. Zie [Aanzetten](#aanzetten).

## Wie kiest wat

De beheerder bepaalt het beleid voor de hele organisatie, de gebruiker kiest daarbinnen:

| Beleid van de beheerder | Wat de gebruiker ziet |
|---|---|
| **Uit** | Geen schakelaar; berichten gaan zoals ze getypt zijn. |
| **De gebruiker kiest** | Een schakelaar die de gebruiker aan of uit zet. De beheerder kiest of hij standaard aan staat; de browser onthoudt de keuze van de gebruiker. |
| **Altijd aan** | De schakelaar staat vast aan, met de tekst *Staat altijd aan (ingesteld door de beheerder)*. Elk bericht gaat met placeholders naar het taalmodel. |

Daarnaast kiest de beheerder welke soorten gegevens verborgen worden en welke namen (zoals van bestuurders) leesbaar blijven. Die keuze geldt in elke stand en is dezelfde als in de app Anonimiseren.

Kies *altijd aan* als het beleid is dat persoonsgegevens nooit naar het taalmodel gaan, bijvoorbeeld bij een model buiten de eigen omgeving. Weet dan dat vragen over een adres of persoon zelf minder goed werken (zie [Is het antwoord nog bruikbaar?](#is-het-antwoord-nog-bruikbaar)) en dat de herkenning nooit volledig is.

## Hoe het werkt voor de gebruiker

1. Boven het invoerveld staat de schakelaar *Persoonsgegevens verbergen*, met een korte uitleg ernaast.
2. De gebruiker typt of plakt de tekst zoals altijd, met de echte namen.
3. Bij versturen vervangt de browser herkende gegevens. Het model krijgt bijvoorbeeld *Schrijf een vriendelijke reactie aan [PERSOON_1] over haar melding op [ADRES_1].*
4. In het antwoord van het model staan weer placeholders. De browser zet in beeld de echte waarden terug, net als in het eigen bericht en de titel van het gesprek. Wie een antwoord kopieert (ook met de kopieerknop), krijgt de echte waarden.
5. Naast de schakelaar staat hoeveel gegevens er verborgen zijn, bijvoorbeeld *2 gegevens verborgen in je laatste bericht: 1 naam en 1 adres*. Met *Bekijk* ziet de gebruiker welke waarde welke placeholder werd.

Dezelfde waarde krijgt in hetzelfde tabblad steeds dezelfde placeholder, ook in een volgend bericht. Zo blijft voor het model duidelijk dat het om dezelfde persoon gaat.

## Wat wel en niet verborgen wordt

- **Wat herkend wordt.** Dezelfde gegevens als in de app [Anonimiseren](anonimiseren.md#wat-de-app-wel-en-niet-herkent): namen, adressen en postcodes, telefoonnummers, e-mailadressen, BSN's, rekeningnummers, kentekens, geboortedatums en persoonlijke nummers zoals een klantnummer. Wat de beheerder bij Anonimiseren uitzet (*Gegevens waarvoor de app voorstellen doet*) wordt ook in de chat niet verborgen, en namen op de lijst *Namen en woorden die standaard leesbaar blijven* (zoals bestuurders) blijven ook in de chat leesbaar.
- **Herkenning is nooit volledig.** Een ongebruikelijke naam, een bijnaam of een omschrijving waaraan iemand te herkennen is ("de buurvrouw van nummer 12"), kan doorglippen. De gebruiker blijft verantwoordelijk voor wat er gedeeld wordt; de schakelaar is een extra vangnet, geen vrijbrief.
- **Bijlagen worden niet aangepast.** Alleen de getypte tekst wordt gemaskeerd. Een geüpload document gaat zoals het is. De chat meldt dat bij een bericht met een bijlage. Gebruik voor documenten eerst [Anonimiseren](anonimiseren.md).
- **Zonder detectieservice geen namen.** Is de detectieservice niet bereikbaar, dan verbergt de browser alleen vaste vormen: e-mailadressen, telefoonnummers, rekeningnummers (met controlegetal), BSN's (met elfproef, na het woord BSN), postcodes en een naam direct na *de heer* of *mevrouw*. De chat waarschuwt daar vóór het versturen voor.

## Privacy

- **De koppeling blijft in de browser.** Welke waarde bij welke placeholder hoort, staat alleen in het geheugen van het geopende tabblad. Ze wordt niet opgeslagen, niet naar de server gestuurd en niet gelogd. Na het herladen van de pagina of in een ander tabblad staan in oudere berichten daarom de placeholders.
- **Het gesprek wordt met placeholders bewaard.** LibreChat slaat het bericht op zoals het naar het model ging. In de gespreksgeschiedenis, in een gedeelde link en in een export (ook bij een [AVG-verzoek](avg-verzoeken.md)) staan dus de placeholders, niet de echte waarden.
- **De herkenning draait op de eigen server.** Om te bepalen wat een naam is, stuurt de browser de tekst naar GovChat Admin, dat hem doorgeeft aan de detectieservice van Anonimiseren. Die draait zonder verbinding naar buiten en bewaart niets. Terug komen alleen de plaatsen en soorten, niet de tekst. Het beheerpaneel schrijft de tekst in geen enkele logregel.
- **Het taalmodel wordt niet om hulp gevraagd.** Ook als bij Anonimiseren *Laat het taalmodel meelezen* aan staat, gebruikt de chat alleen de eigen regels en namenlijsten.

## Is het antwoord nog bruikbaar?

Voor het herschrijven, samenvatten, vertalen of beoordelen van een tekst maakt het voor het model zelden uit hoe iemand heet: het neemt de placeholder over op de plek waar de naam hoort. Grenzen:

- Het model kan niets zeggen over de persoon of het adres zelf (*ligt [ADRES_1] in een beschermd stadsgezicht?*). Zet de schakelaar voor zo'n vraag uit als het adres zelf geen persoonsgegeven is, of vraag het zonder huisnummer.
- Een aanhef of verbuiging die van de naam afhangt (*heer* of *mevrouw*) kan het model niet afleiden uit `[PERSOON_1]`. Zeg het erbij als het ertoe doet.
- Schrijft het model een placeholder iets anders terug, zoals `[Persoon 1]` of `PERSOON_1`, dan herkent de browser die ook. Verzint het model een eigen naam, dan blijft die staan.

Probeer de functie met verzonnen teksten voordat je hem voor iedereen aanzet, en kijk of de antwoorden van jullie model goed bruikbaar blijven.

## Aanzetten

1. Start de detectieservice van Anonimiseren, zoals beschreven in [Anonimiseren: in gebruik nemen](anonimiseren.md#in-gebruik-nemen). De app Anonimiseren zelf hoeft niet aan te staan.
2. Open **GovChat Admin → Anonimiseren** en zet onder *Persoonsgegevens verbergen in de chat* de schakelaar *Bied in de chat de schakelaar “Persoonsgegevens verbergen” aan* aan. Of zet `ANONIMISEREN_CHAT_MASK_ENABLED=true` in `.env`.
3. Kies of de schakelaar bij gebruikers standaard aan staat. Een gebruiker kan hem zelf uitzetten; de browser onthoudt die keuze (alleen aan of uit, geen gegevens). Of zet *Altijd aan* aan: dan kan de gebruiker hem niet uitzetten en telt de standaardstand niet.
4. Herlaad de chat. Binnen vijf minuten zien gebruikers de schakelaar boven het invoerveld.

| Instelling in het paneel | Omgevingsvariabele | Standaard |
|---|---|---|
| Bied in de chat de schakelaar “Persoonsgegevens verbergen” aan | `ANONIMISEREN_CHAT_MASK_ENABLED` | `false` |
| De schakelaar staat bij gebruikers standaard aan | `ANONIMISEREN_CHAT_MASK_DEFAULT_ON` | `true` |
| Altijd aan: gebruikers kunnen de schakelaar niet uitzetten | `ANONIMISEREN_CHAT_MASK_ALWAYS_ON` | `false` |

Wat in het paneel is opgeslagen, gaat vóór de omgevingsvariabele. Welke gegevens herkend worden en welke namen leesbaar blijven, stel je in bij dezelfde pagina onder *Voorstellen*; dat geldt voor de app en de chat samen.

## Toets

De antwoorden op de [toetsvragen](toetsvragen.md), kort. De details staan hierboven.

1. **Voor wie en wat.** Medewerkers die een tekst met gegevens van inwoners of collega's door de chat laten bewerken. Ze typen zoals altijd; de browser verbergt de gegevens voor het model.
2. **Goed werken.** Het model krijgt alleen placeholders; de gebruiker ziet in het eigen bericht en het antwoord de echte waarden. De melding naast de schakelaar zegt wat er verborgen is.
3. **Uitzetten.** Zonder `enabled` in `chat-mask.json` verschijnt er niets en verandert er niets aan de chat; er blijft niets draaien. De detectieservice draait alleen als Anonimiseren is gestart.
4. **Welke gegevens.** De getypte tekst van een bericht, met mogelijk persoonsgegevens en bijzondere persoonsgegevens. Die laatste herkent de functie niet.
5. **Waarheen.** De tekst gaat naar GovChat Admin en de detectieservice op de eigen server. Naar het taalmodel gaat alleen de tekst met placeholders.
6. **Bewaren.** De herkenning bewaart niets. De koppeling blijft in het geheugen van het tabblad. LibreChat bewaart het gesprek met placeholders, zoals elk gesprek.
7. **Wie ziet het.** Alleen de gebruiker ziet de echte waarden, in het eigen tabblad.
8. **Logbestanden.** De tekst komt niet in logregels; de proxy en GovChat Admin loggen alleen het adres van het verzoek.
9. **Verwijderen.** Er is niets apart te verwijderen; het gesprek verwijdert de gebruiker zoals elk gesprek.
10. **Extra onderdelen.** Geen nieuwe container; wel de bestaande detectieservice van Anonimiseren, zonder verkeer naar buiten.
11. **Geheimen.** Geen nieuwe. `ANONIMISEREN_SERVICE_TOKEN` blijft in `.env`.
12. **Gebruiker.** Het herkenningsverzoek gaat alleen met een geldig toegangstoken van LibreChat en alleen vanaf de eigen website.
13. **Externe inhoud.** De tekst is alleen invoer voor de vaste regels; er is geen taalmodel bij de herkenning betrokken.
14. **Images.** Geen nieuwe images.
15. **Toegang beperken.** Nee, de schakelaar geldt voor iedereen in de chat als de beheerder hem aanzet. De beheerder kiest of elke gebruiker hem zelf mag uitzetten of dat hij altijd aan staat.
16. **Taalmodel.** Het model van de chat zelf; de herkenning gebruikt geen model.
17. **Hoog risico.** Nee: de functie verbergt gegevens voor het model en neemt geen besluit.
18. **Transparantie.** Ongewijzigd: het antwoord komt in de chat, zoals altijd.
19. **Besluit.** Geen; de gebruiker kiest zelf wat er verstuurd wordt en ziet wat er verborgen is. Staat de functie altijd aan, dan ziet de gebruiker dat aan de vaste schakelaar.
20. **Beperkingen.** Naast de schakelaar (geen namen zonder detectieservice, bijlagen niet aangepast) en in dit document.

## Techniek

- De browser leest `/govchat-overlay/chat-mask.json` (alleen `enabled`, `defaultOn` en `alwaysOn`). Met `alwaysOn: true` telt een eigen keuze in `localStorage` niet en kan de schakelaar niet worden uitgezet. Zonder dat bestand, of met `enabled: false`, verschijnt de schakelaar niet en verandert er niets aan de chat.
- Bij versturen vraagt de browser `POST /govchat-api/chat-mask/detect` met de tekst, alleen met het toegangstoken van LibreChat. GovChat Admin roept `POST /detect-text` van de detectieservice aan en filtert het antwoord op de gekozen soorten en de lijst met leesbare namen. Teksten langer dan 50.000 tekens worden geweigerd.
- `GET /govchat-api/chat-mask/status` zegt of namen nu herkend kunnen worden.
- De code staat in [`overlay/src/shared/chat-mask.js`](../overlay/src/shared/chat-mask.js) (pagina) en [`chat-mask-core.js`](../overlay/src/shared/chat-mask-core.js) (regels). Tests: [`tests/overlay/chat-mask.test.js`](../tests/overlay/chat-mask.test.js), [`tests/overlay/chat-mask-browser.cjs`](../tests/overlay/chat-mask-browser.cjs) en de routetests in [`tests/anonimiseren/routes.test.js`](../tests/anonimiseren/routes.test.js).

Nog niet: de Versimpelaar en de Vertaler hebben deze schakelaar niet. Daar gaat de tekst zoals hij is naar het model.
