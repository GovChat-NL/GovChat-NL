# AVG-verzoeken: inzage en verwijdering per medewerker

Een medewerker heeft onder de AVG recht op inzage in de eigen gegevens en op verwijdering ervan. In GovChat Admin handel je zo'n verzoek af op de pagina **AVG-verzoeken** (groep *Toegang en controle*), zonder zelf in databases te zoeken. Je zoekt de medewerker op, ziet wat GovChat-NL van die persoon bewaart en maakt een export of verwijdert alles. Alleen een beheerder met de rol *Volledig beheer* (of het gedeelde wachtwoord) kan dit; andere rollen, ook *Alleen lezen*, zien geen gegevens van medewerkers. Zie [beheerders en rollen](beheerders-en-rollen.md). Het [wijzigingslogboek](wijzigingslogboek.md) noemt bij elke export en verwijdering de beheerder.

## Zo werkt het

1. Zoek de medewerker op met het e-mailadres, een deel van de naam of het gebruikers-id.
2. Kies de medewerker. Je ziet per onderdeel hoeveel er is bewaard: gesprekken, berichten, uploads, prompts en dergelijke in de chat, en per app wat er in GovChat Admin staat.
3. **Inzage.** Met **Export maken** krijg je één ZIP-bestand. Na het downloaden is de export weg uit GovChat; hij wordt nergens bewaard. Een export die niet wordt gedownload, wordt na een uur opgeruimd.
4. **Verwijderen.** Typ ter bevestiging het e-mailadres over en kies **Alles verwijderen**. GovChat verwijdert het account met alles wat erbij hoort en controleert daarna of er nog iets van de medewerker over is. Het resultaat zie je direct: *alles verwijderd*, of een lijst met wat er over is.

Elke gedownloade export en elke verwijdering komt in het [wijzigingslogboek](wijzigingslogboek.md) als *AVG-inzage* of *AVG-verwijdering*. Daar staat geen naam of e-mailadres, alleen een korte code die uit het gebruikers-id is afgeleid. Houd de koppeling tussen het verzoek en die code bij in je eigen registratie van AVG-verzoeken.

Meldt een medewerker zich na verwijdering opnieuw aan via de organisatie (SSO), dan maakt LibreChat een nieuw, leeg account aan. Wil je dat voorkomen, blokkeer de medewerker dan ook in de identiteitsprovider.

## Wat er in de export zit

| Map in de ZIP | Inhoud |
| --- | --- |
| `LEESMIJ.txt` | Uitleg van de indeling, en wat niet in de export zit |
| `chat/account.json` | Het account, zonder wachtwoord, beveiligingscodes en tokens |
| `chat/<onderdeel>.json` | Alles uit de chat per onderdeel, zoals `Conversation.json` en `Message.json` |
| `chat/gesprekken/` | Elk gesprek als leesbare tekst |
| `chat/bestanden/` | Geüploade en gemaakte bestanden |
| `apps/<app>/` | Gegevens uit de apps, zoals transcripties, vertalingen en Office-bestanden |
| `overzicht.json` | Aantallen per onderdeel, bestanden die niet konden worden meegenomen en wat buiten de export valt |

Van eigen sleutels, koppelingstokens en aanmeldsessies staat alleen in de export dat ze bestaan, met naam en datum. De waarde zelf gaat nooit mee. Een bestand groter dan 200 MB, of een bestand in een opslag die de werker niet kan lezen, staat in `overzicht.json` onder *bestandenNietMeegenomen*.

## Waar gegevens van een medewerker staan

Dit is het overzicht per functionaliteit. Het beheerpaneel en de werker gebruiken het bij elk verzoek.

### In de chat (LibreChat)

De chatgegevens staan in MongoDB en in de bestandsopslag van LibreChat. Het beheerpaneel heeft daar zelf geen toegang toe. Het geeft het verzoek door aan de werker `govchat-retention`, die op hetzelfde vastgezette LibreChat-image draait als de chat en ook het [bewaarbeleid](retention-policy.md) uitvoert. Beide containers delen daarvoor de map `${GOVCHAT_DATA_ROOT}/privacy`.

De werker zoekt zelf uit welke collecties gegevens van een gebruiker bevatten. Elke collectie met een eigenaarveld (`user`, `userId`, `author` of `ownerId`, of een rechtenregel met de gebruiker als principal) telt mee. Zo valt een collectie die een nieuwe LibreChat-versie toevoegt vanzelf onder export, verwijdering en controle. Voorbeelden: gesprekken, berichten, geüploade bestanden, gedeelde links, voorinstellingen, promptgroepen, agents, geheugen, labels, projecten, sessies, eigen sleutels, tegoed en verbruik, toolaanroepen en toegangsrechten.

Bij verwijderen gaat de werker in deze volgorde te werk:

1. Bestanden via de bestandsdienst van LibreChat, zodat ze ook uit de opslag (lokaal, S3 of Azure) en uit de vectorindex verdwijnen.
2. Gesprekken via de verwijderfunctie van LibreChat, met de berichten en de zoekindex.
3. Promptgroepen via LibreChat, met hun versies en rechten.
4. Alle overige records met een eigenaarveld. Uit groepen wordt de medewerker als lid gehaald.
5. Het account zelf en de eigen mappen van de gebruiker in de bestandsopslag.
6. De controle: de werker telt in alle collecties opnieuw of er nog iets van de gebruiker is.

Beheerrecords die alleen vermelden wie ze heeft aangemaakt (`createdBy`, `updatedBy`, `grantedBy`), zoals een rol of een systeeminstelling, zijn van de organisatie en blijven staan. Het overzicht en de uitkomst noemen ze wel.

### In GovChat Admin (de apps)

| App | Wat er per medewerker staat |
| --- | --- |
| Versimpelaar | Opdrachten, vereenvoudigde teksten en geüploade documenten |
| Vertaler | Vertaalopdrachten, resultaten en geüploade documenten |
| Anonimiseren | Geüploade documenten, voorstellen en beslissingen |
| Transcriptie | Opnames, transcripten, uitwerkingen, eigen instellingen, en vermeldingen in de deellijst van andermans vergadering |
| Office-documenten | Word-, PowerPoint- en Excel-bestanden die de assistent maakte of aanpaste, en tijdelijk bewaarde kopieën van geüploade Office-bestanden |
| Rondleiding | Welke stappen de medewerker heeft gezien |
| Feedback en ideeën | Berichten die de medewerker instuurde via [Feedback en ideeën](feedback-en-ideeen.md), met naam en e-mailadres als hij contact toestond |
| Afbeeldingstaken | Opdrachten voor afbeeldingen die nog in de wachtrij of in de bewaartermijn staan |

Bij verwijderen wordt de medewerker ook uit de deellijst van andermans transcripties gehaald. De vergadering zelf blijft van de eigenaar.

### Niet automatisch meegenomen

Deze plekken kunnen gegevens van een medewerker bevatten, maar zijn niet per persoon te exporteren of te verwijderen. De pagina noemt ze bij elk verzoek. Neem ze mee in je antwoord aan de medewerker.

| Plek | Wat je doet |
| --- | --- |
| Back-ups en momentopnamen | Wat al in een back-up staat, blijft daar tot de back-up verloopt. Leg in je antwoord uit hoe lang dat is. |
| Verbruiksregistratie in LiteLLM | Kan per verzoek een gebruikers-id en verbruik bevatten. Controleer de instellingen van LiteLLM; zie [bewaarbeleid](retention-policy.md#wat-dit-beleid-niet-dekt). |
| Mislukte uitvoeringen in n8n | Kunnen de inhoud van een mislukt verzoek bevatten en verlopen na `N8N_EXECUTION_RETENTION_HOURS`. |
| Logboeken en wijzigingslogboeken | Bevatten technische gegevens zoals een gebruikers-id of sessiecode, en verlopen op grootte of leeftijd. Ze zijn nodig voor de verantwoording. |
| Taalmodelleveranciers | Wat een leverancier bewaart, valt onder de verwerkersovereenkomst met die leverancier. |

## Instellingen

Er zijn geen nieuwe instellingen voor beheerders. De gedeelde map staat vast in `docker-compose.yml`: `${GOVCHAT_DATA_ROOT}/privacy`, in het beheerpaneel als `/privacy` en in de werker als `/app/govchat-privacy`, via de interne variabele `GOVCHAT_PRIVACY_DIR`. De container `librechat-permissions` maakt de map aan en geeft hem aan de gebruiker van LibreChat. De map bevat alleen tijdelijke verzoeken en uitkomsten en wordt na een uur opgeruimd.

Toont de pagina dat de werker niet reageert, controleer dan of `govchat-retention` draait (`docker compose ps govchat-retention`) en bekijk het logboek op regels met `[govchat-avg]`.

## Voor ontwikkelaars: een nieuw onderdeel aansluiten

Slaat een nieuw onderdeel iets per gebruiker op, dan moet het aansluiten op AVG-verzoeken:

- **In LibreChat (MongoDB):** geef het model een eigenaarveld met een van de namen hierboven. Dan doet de werker de rest. Heeft het verwijderen een eigen stap nodig (bijvoorbeeld bestanden in een externe opslag), voeg die dan toe in `scripts/govchat-user-data.js`.
- **In GovChat Admin:** geef de opslag drie functies, `privacyCount(userId)`, `privacyExport(userId)` en `privacyRemove(userId)`, zet het onderdeel in `LOCAL_SOURCES` in `services/admin-overlay/admin/lib/privacy-sources.js` en geef het door aan `createPrivacySources` in `server.js`.

De test `tests/admin/privacy-sources.test.js` zoekt in het beheerpaneel naar opslag per gebruiker en faalt als een onderdeel niet is aangesloten. De end-to-end test (`node tests/e2e/run.js avg`, zie [tests/e2e/README.md](../tests/e2e/README.md)) maakt een testgebruiker aan, exporteert en verwijdert die via het beheerpaneel en controleert dat er daarna niets van over is.
