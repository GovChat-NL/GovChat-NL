# Beveiliging van de reverse proxy en afscherming tussen gebruikers

Dit document beschrijft de beveiliging van de publieke ingang van LibreChat: de proxy uit `docker-compose.yml` en `nginx/librechat-overlay.conf`. Voor afbeeldingen van gebruikers en voor het opvragen van afbeeldingstaken geldt: bij twijfel wordt toegang geweigerd. Deze maatregelen vervangen niet de autorisatie in LibreChat, MongoDB, n8n of de modelgateway zelf.

## Wat de proxy doet

- **Limieten.** Nginx hanteert per verbonden adres een maximum aan verbindingen en verzoeken, time-outs voor het verzoek en de inhoud, en per route eigen grenzen voor grootte en tempo. Achter een ingress gelden die limieten pas per gebruiker nadat je de adresreeksen van die ingress hebt ingesteld; zie hieronder. De bestanden van LibreChat zelf onder `/assets/` hebben een eigen, ruimere grens (100 per seconde, met een buffer van 400): LibreChat v0.8.9 vraagt er bij de eerste paginaweergave ruim honderd tegelijk op, en onder de gewone grens bleef de inlogpagina dan leeg.
- **Toegangslog met referentiecode.** Elk verzoek krijgt een code van tien tekens uit de eigen `$request_id` van nginx. Die gaat als `X-Request-Id` naar de diensten en terug naar de browser; een `X-Request-Id` van de client wordt genegeerd. De toegangslog bevat adres, tijdstip, methode, pad zonder querystring, status, grootte, duur en de code, maar niet de verwijzer of de browsergegevens. Zie [referentiecodes](referentiecodes.md).
- **n8n is dicht.** Geen enkel pad van n8n wordt publiek doorgegeven: elk verzoek onder `/n8n/` krijgt 404. De Versimpelaar-pagina gebruikt `/govchat-api/versimpelaar`, waarvoor de gebruiker ingelogd moet zijn; de n8n-webhook daarachter is alleen via het Docker-netwerk bereikbaar. Compose publiceert de poort van de n8n-editor niet.
- **Interne routes zijn dicht.** Routes die alleen interne diensten aanroepen en die met een token zijn beveiligd, geven op de publieke ingang 404: `/govchat-api/internal/`, `/govchat-api/crawler/internal/`, `/govchat-api/orchestrator/tools/`, `/govchat-api/office/tools`, `/govchat-api/office/uploads`, `/govchat-api/document-library/tools`, `/govchat-api/document-library/ingestion/` en de configuratie-API `/govchat-api/config/` (inclusief het verkleinen van afbeeldingen). n8n bereikt ze via het Docker-netwerk; de chat leest de configuratie uit de gepubliceerde bestanden onder `/govchat-overlay/`. Van buiten is een token alleen dus nooit genoeg. Dat geldt ook voor een andere schrijfwijze van zo'n pad, zoals `/govchat-api/Internal/` met een hoofdletter: de proxy weigert die, en GovChat Admin behandelt paden zelf ook hoofdlettergevoelig.
- **Het beheerpaneel luistert alleen lokaal.** De poort van GovChat Admin is gebonden aan de server zelf, voor onderhoud. Gebruik een SSH-tunnel of het Docker-netwerk in plaats van de poort publiek te maken.
- **Databases en beheeringangen luisteren alleen lokaal.** De poorten van MongoDB, LiteLLM, het beheerpaneel van LibreChat, PgAdmin en GovChat Admin zijn standaard aan de server zelf gebonden. Heb je voor beheer een MongoDB-client op afstand nodig, zet `MONGO_BIND_IP` dan bewust en beperk die poort in de firewall of het VPN tot uitdrukkelijk genoemde adresreeksen.
- **Limieten in de chat.** Bij een nieuw chatbericht vraagt nginx met `auth_request` aan GovChat Admin of de gebruiker nog een vraag mag stellen (zie [limieten](limieten.md)). Is de limiet bereikt, dan krijgt de gebruiker status 429 met de melding. Anders dan bij de afbeeldingen hieronder gaat het bericht door als de controle zelf niet werkt: een limiet is een rem op gebruik, geen toegangscontrole.
- **Afbeeldingen per gebruiker.** Een afbeelding van een gebruiker staat alleen op `/images/<gebruikers-id>/<bestandsnaam>`. Nginx controleert met `auth_request` de ondertekende refresh-cookie van LibreChat en eist dat de gebruiker uit het token dezelfde is als het gebruikers-id in het pad. Geweigerd worden: een lege, ontbrekende of ongeldige cookie, een andere eigenaar, de oude gedeelde afbeeldingspaden, en elk verzoek terwijl de controledienst niet werkt. De header `Referer` telt niet als autorisatie.
- **Beoordelingen in het Beleidskompas.** Alleen een ingelogde chatgebruiker kan een beoordeling sturen, van dezelfde herkomst en hooguit 30 keer per uur. De gebruiker wordt alleen voor die limiet herkend en niet opgeslagen.
- **Geen CORS tenzij ingesteld.** Het beheerpaneel stuurt alleen een CORS-header voor de leesroutes onder `/api/config` als `GOVCHAT_OVERLAY_CORS_ORIGIN` een herkomst bevat. Leeg betekent: geen header.
- **Afbeeldingstaken.** De API voor afbeeldingstaken eist een geldig refresh-token, accepteert alleen POST-verzoeken van dezelfde herkomst en koppelt elke taak aan de gecontroleerde gebruiker. Vraagt een andere gebruiker de taak op, dan krijgt die 404. Er geldt een maximum aan lopende taken per gebruiker, en er is geen gedeeld token dat in de browser zichtbaar is.
- **De afbeeldingsworkflow.** De workflow vergelijkt het token van de aanroeper op een manier die geen tijdsverschil prijsgeeft, en controleert het gebruikers-id, de prompt, het formaat en de kwaliteit. Hij controleert het antwoord van de aanbieder en de eerste bytes van het PNG- of JPEG-bestand, schrijft bestanden in een map per eigenaar, en hanteert met een exclusieve vergrendeling een voortschrijdend maximum van zes afbeeldingen per gebruiker per uur, over alle interne ingangen van de workflow samen.
- **Geen identiteit, geen uitvoering.** Zonder een vertrouwde interne gebruikersidentiteit voert de workflow niets uit. Neem `user_id` nooit over uit de browser en laat het model die waarde nooit zelf invullen. Gasten van een gedeelde chat krijgen geen toegang tot privé-afbeeldingen. Voor publieke of gedeelde afbeeldingslinks is een aparte autorisatie met een einddatum nodig.
- **Uitloggen en blokkeren.** De Versimpelaar, de Vertaler en de Transcriptie vragen bij elk verzoek LibreChat of het toegangstoken nog geldig is (het antwoord wordt hooguit een minuut onthouden). Uitloggen, een verwijderd account of een blokkade werkt daar dus binnen een minuut. Afbeeldingen en downloads van Office-bestanden worden via een gewone link geopend, zonder toegangstoken; daar telt de ondertekende refresh-cookie. Die blijft na uitloggen geldig tot hij verloopt, maar geeft alleen toegang tot de eigen bestanden.
- **Adres en ondertekening.** `PUBLIC_BASE_URL` moet het adres zijn dat de browser ziet. De controle van het refresh-token gebruikt `JWT_REFRESH_SECRET`, en anders `JWT_SECRET`.

## Wat je instelt voordat je in productie gaat

De dienst kan achter een externe proxy staan die TLS afhandelt. Neem de headers `X-Forwarded-For` en `X-Forwarded-Proto` **niet** zomaar over van een willekeurige client. Zet de exacte adresreeksen van de vertrouwde ingress in beide bestanden:

- `nginx/trusted-proxies.conf`: `set_real_ip_from <adresreeks-van-de-ingress>;`
- `nginx/trusted-proxies.geo`: `<adresreeks-van-de-ingress> 1;`

Gebruik één regel per adresreeks van een proxy of CDN. Voeg nooit `0.0.0.0/0` of `::/0` toe. De bestanden worden alleen-lezen in Nginx gekoppeld.

Zolang er geen reeksen zijn ingesteld, negeert Nginx bewust het doorgegeven clientadres en gebruikt het het adres van de directe verbinding; als protocol naar LibreChat geldt `$scheme`. Die standaard is veilig tegen vervalste headers, maar LibreChat kan daardoor HTTP zien terwijl de gebruiker HTTPS gebruikt. Stel dus eerst de echte adresreeksen van de ingress vast voordat je de wijziging in productie neemt.

De proxy accepteert alleen de hostnaam uit `PUBLIC_BASE_URL`, of de namen uit `GOVCHAT_SERVER_NAMES`. Een verzoek met een onbekende `Host`-header wordt gesloten met status 444. Zie [deploymentconfiguratie](deployment-configuration.md).

Laat de externe proxy alleen naar deze Nginx-ingang wijzen. Publiceer `librechat:3080`, `govchat-overlay-admin:3002` en `n8n:5678` niet daarnaast rechtstreeks. Zet `NGINX_IMAGE` in productie op een goedgekeurde, gescande en onveranderlijke image (bij voorkeur een versie met digest). Zonder die variabele gebruikt Compose een Alpine-image met een versienummer.

HSTS en een strikte Content Security Policy staan in deze container bewust niet aan: TLS eindigt bij de ingress ervoor, en of LibreChat en de overlay ermee werken moet apart van begin tot eind worden getest. Zet HSTS alleen aan op de HTTPS-ingress, en pas nadat vaststaat dat alle hostnamen en subdomeinen alleen via HTTPS werken. Zet geen CSP aan zonder in een browser OAuth, streaming, audio, uploads en de scripts van de overlay te testen.

## Stap voor stap controleren en uitrollen

1. Stel de echte adresreeksen van de externe reverse proxy en het HTTPS-gedrag vast. Vul de twee bestanden met vertrouwde proxy's in en loop de keten daarna na met de eigenaar van de infrastructuur.
2. Controleer de configuratie met `docker compose --env-file .env config -q`. Controleer op de server de Nginx-configuratie met `docker compose --env-file .env run --rm --no-deps librechat-proxy nginx -t`. Pas het pad naar het `.env`-bestand aan je eigen indeling aan.
3. Rol uit naar een testomgeving en controleer:
   - Nginx start met een alleen-lezen bestandssysteem;
   - aanmelden (ook via OAuth), uploads, streaming en de realtime WebSocket werken;
   - geen enkel pad onder `/n8n/` is bereikbaar;
   - de poorten van n8n en de beheeringangen zijn van buiten niet bereikbaar;
   - bij verzoeken via de vertrouwde proxy blijft het publieke protocol behouden.
4. Controleer de toegang tot afbeeldingen met twee accounts. De eigenaar ziet de eigen afbeelding. Een andere ingelogde gebruiker, een uitgelogde browser, een rechtstreeks adres zonder `Referer` en een verzonnen `Referer` krijgen haar niet. Test ook een ongeldig en een verlopen refresh-token, en een GovChat Admin die niet bereikbaar is: de toegang moet dan geweigerd worden.
5. Controleer de grenzen van de afbeeldingstaken. Een verzoek zonder aanmelding mislukt. De eigenaar kan een taak maken en opvragen. Gebruiker B kan de taak van gebruiker A niet opvragen. Een verkeerde `Origin` mislukt. Een ongeldige prompt, een ongeldig formaat of een ongeldige kwaliteit mislukt. Het maximum aan lopende taken en de limieten van Nginx geven 429.
6. Importeer `agents/n8n/workflows/algemeen/image-generator-litellm.json` via de gewone bootstrap of releaseprocedure van n8n. Test een geslaagde PNG en JPEG, een ongeldig webhooktoken, een ontbrekende gebruikersidentiteit, een ongeldig of te groot antwoord van de aanbieder, en uitgeschakelde beeldgeneratie.
7. Rol eerst uit naar een kleine groep gebruikers. Kijk naar het aantal antwoorden 401, 403, 404 en 429 van Nginx, naar mislukte controles van de overlay en naar de rechten op de opslag. Breid daarna uit.

De limieten op verzoeken zijn een eerste bescherming en vervangen geen capaciteitstest. Stel ze bij aan de hand van echt chat-, streaming- en WebSocket-verkeer, en houd strengere limieten voor routes die veel kosten.

## Terugdraaien

Draai een wijziging in de applicatie terug met een beoordeelde revert-commit en rol de vorige versie van de container en de configuratie opnieuw uit. Herstel bij het terugdraaien geen afbeeldingspaden die voor iedereen leesbaar zijn, en geen tokens die met de browser worden gedeeld. Werken de afbeeldingen per eigenaar niet, houd de afbeeldingsroute dan dicht, zorg dat de chat beschikbaar blijft en herstel eerst de controle van de refresh-cookie, de adresreeksen van de proxy of de rechten op het bestandssysteem.

De verwijderde publieke poort van n8n, de beheer- en databasepoorten die alleen lokaal luisteren, en de controle op de eigenaar van afbeeldingen zijn bewuste beveiligingsgrenzen. Een tijdelijke uitzondering moet in de firewall zijn beperkt en een einddatum hebben.
