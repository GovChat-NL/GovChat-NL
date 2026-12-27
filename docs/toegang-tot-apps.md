# Toegang tot apps per groep of gebruiker

Standaard mag iedereen die is ingelogd alle apps gebruiken. Een beheerder kan een app afschermen, zodat alleen bepaalde groepen of losse gebruikers hem mogen gebruiken. Dat kan bijvoorbeeld met groepen uit Microsoft Entra ID.

Zolang je niets instelt, verandert er niets.

## Wat gebruikers merken

Een gebruiker die geen toegang heeft tot een afgeschermde app:

- ziet de app niet in het appmenu en niet op het startscherm;
- krijgt op de pagina van de app (bijvoorbeeld via een bladwijzer) de melding *Je hebt geen toegang tot …*, met een knop naar de chat;
- wordt door de server geweigerd bij elk verzoek van die app. Verbergen in het menu is dus niet de enige beveiliging.

## Instellen in het beheerpaneel

Open **GovChat Admin → Toegang**.

1. Zet onder **Groepen en rollen** de groepen neer die je wilt gebruiken. Het *kenmerk* is de waarde die in het inlogtoken staat: bij Entra ID het object-id van een beveiligingsgroep, of de waarde van een app-rol. De *naam* is alleen een geheugensteun voor beheerders.
2. Kies bij een app **Alleen deze groepen en gebruikers** en vink de groepen aan.
3. Vul zo nodig **losse gebruikers** in: één e-mailadres per regel. Zij krijgen toegang, ook als ze in geen van de groepen zitten. Gebruik het adres waarmee iemand inlogt.
4. Klik op **Opslaan**. De wijziging geldt direct, zonder herstart.

Het startscherm en de chat zijn alleen navigatie en kun je hier niet afschermen. Wie mag inloggen regel je bij je identiteitsprovider (zie `OPENID_REQUIRED_ROLE`).

## Instellingen

Elke instelling heeft een omgevingsvariabele als standaard. Wat je opslaat in het beheerpaneel gaat vóór de omgevingsvariabelen. Met **Terug naar de serverinstellingen** vervalt de keuze uit het paneel weer. De pagina laat zien welke bron nu geldt.

| Instelling | Omgevingsvariabele | Standaard | Voorbeeld |
|---|---|---|---|
| Groepen of rollen per app | `GOVCHAT_APP_ACCESS_RULES` | leeg (iedereen) | `{"transcriptie":["00000000-0000-0000-0000-000000000000"]}` |
| Losse gebruikers per app | `GOVCHAT_APP_ACCESS_USERS` | leeg | `{"transcriptie":["voornaam.achternaam@organisatie.example"]}` |
| Claims waarin groepen en rollen staan | `GOVCHAT_APP_ACCESS_CLAIMS` | `groups,roles` | `groups` |

De eerste twee zijn JSON: per app-id een lijst. De app-id's staan op de pagina **Toegang** achter de naam van de app (bijvoorbeeld `versimpelaar`, `vertaler`, `transcriptie`, `afbeelding-generator`, `beleidskompas`, `anonimiseren`, `alt-teksten`).

Opgeslagen keuzes staan in `private/app-access.json` in de datamap van de adminservice. Dat bestand bevat e-mailadressen, dus persoonsgegevens: neem het mee in je back-up- en bewaarbeleid. Naar de browser gaat alleen welke apps zijn afgeschermd, nooit voor welke groepen of personen.

Bij een ongeldige waarde in een omgevingsvariabele of een beschadigd opslagbestand blijven de apps **dicht** tot het is hersteld. De pagina **Toegang** en het logboek van de adminservice noemen de oorzaak. Opslaan in het paneel herstelt het direct.

Wil je niet de toegang maar het gebruik begrenzen, zie dan [limieten per gebruiker en groep](limieten.md). Die gebruiken dezelfde groepen.

## Entra ID klaarzetten

GovChat leest de groepen uit het token waarmee de gebruiker is ingelogd. Daarvoor moet `OPENID_REUSE_TOKENS` aanstaan (de standaard in `docker-compose.yml`) en moeten de groepen in het token staan:

1. Open bij de app-registratie van GovChat **Tokenconfiguratie** en voeg de **groepsclaim** toe voor het ID-token en het toegangstoken. Kies bij voorkeur **Groepen die aan de toepassing zijn toegewezen**.
2. Wijs de groepen toe aan de toepassing onder **Bedrijfstoepassingen → Gebruikers en groepen**.
3. Kopieer het object-id van elke groep naar de pagina **Toegang**.
4. Laat gebruikers opnieuw inloggen. Een nieuw lidmaatschap staat pas in een nieuw token.

Je kunt in plaats van groepen ook **app-rollen** gebruiken. Vul dan de waarde van de rol in als kenmerk. GovChat kijkt standaard in de claims `groups` en `roles`.

Goed om te weten:

- **Veel groepen.** Is iemand lid van meer dan ongeveer 200 groepen, dan laat Entra ID de lijst uit het token weg. GovChat vraagt de groepen dan niet elders op: die gebruiker krijgt geen toegang tot afgeschermde apps. Het logboek van de adminservice meldt dit. Met alleen toegewezen groepen of met app-rollen voorkom je het. Een losse gebruiker op e-mailadres werkt altijd.
- **Zonder Entra ID.** Bij lokale accounts staan er geen groepen in het token. Je kunt dan alleen met losse gebruikers werken. Het e-mailadres komt uit het account in LibreChat; dat is alleen betrouwbaar als gebruikers hun adres niet zelf vrij kunnen kiezen (inloggen via de identiteitsprovider, of registratie met e-mailverificatie).
- **Intrekken.** De server controleert elk verzoek opnieuw en onthoudt een goedgekeurd token hooguit een minuut. Een wijziging op de pagina **Toegang** geldt direct. Een gebruiker die in Entra ID uit een groep is gehaald, verliest de toegang zodra zijn token is verlopen en vernieuwd.

## Wat wordt afgedwongen

| App | Menu en startscherm | Pagina | Server |
|---|---|---|---|
| Versimpelaar, Vertaler, Transcriptie | verborgen | melding | alle verzoeken van de app geweigerd |
| Afbeelding generator (venster in het appmenu) | verborgen | n.v.t. | verzoeken van het venster geweigerd |
| Beleidskompas | verborgen | melding | alleen de feedbackroute |
| Eigen koppelingen naar andere pagina's | verborgen | n.v.t. | niet; die pagina regelt zijn eigen toegang |

Het Beleidskompas voert zijn gesprekken via de chat van LibreChat. Die valt buiten deze instelling. Hetzelfde geldt voor de tools van de orkestrator in de chat, zoals afbeeldingen maken: deze instelling gaat over de apps in het appmenu.

## Techniek en tests

- [Opslag en beslissing](../services/admin-overlay/admin/lib/app-access.js): voorrang, validatie, publicatie en het lezen van de claims. De server laat eerst LibreChat het token goedkeuren (geldig, bestaand account, niet geblokkeerd) en leest pas daarna de groepen uit hetzelfde token.
- [Routes](../services/admin-overlay/admin/lib/app-access-routes.js): de bewaking vóór de routes van de apps, `/api/apps/access` voor de ingelogde gebruiker en `/api/admin/app-access` voor het paneel (beheerderssessie, alleen same-origin wijzigingen).
- [Frontend](../overlay/src/shared/app-access.js) en [paginabewaking](../overlay/src/shared/app-access-guard.js).
- Tests: `tests/app-access/` en `tests/overlay/app-access.test.js`. Een lokale demo zonder echte diensten start je met `NODE_PATH=services/admin-overlay/admin/node_modules node tests/app-access/ux-demo-server.cjs`.

Een nieuwe app met een eigen API sluit je aan door zijn paden toe te voegen aan `APP_API_PATHS` in `app-access.js` en de paginabewaking in zijn `index.html` te laden.
