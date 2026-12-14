# PR #100: expliciete foutcatalogusreview

## Reviewgrens

Deze review vergelijkt de bibliotheekfeature op `a999039` met dev `c086e3c`.
De CI-gate meldde gewijzigde foutbronnen: alleen een nieuwe digest opslaan zou
de ontbrekende bibliotheekcodes en onjuiste gedeelde tooluitleg niet herstellen.
Er zijn uitsluitend publieke bronbestanden gelezen, geen runtimegegevens,
deploymentconfiguratie, providerlogs of credentials.

| Gewijzigde bron | Inhoudelijke beoordeling |
| --- | --- |
| `scripts/build-manual-content.py` | Bibliotheekuitleg is afzonderlijk van persoonlijke uploads en handleiding; samenvattingen zijn bronselectiehulp, geen bewijs; versiegebonden passages zijn geen pagina's. Generator is gefingerprint, niet als gebruikersfout geïnventariseerd. |
| `scripts/librechat-manual-context-preload.js`, `manual-context.js`, `manual-features.js`, `manual-tools.js`, `manual-model.js` | Nieuwe capability vereist expliciet geldig beleid en effectieve workflowbinding. Afwezige legacy-toggle is uit, ongeldige bron is onbekend. Geen nieuwe persoonlijke uploadrechten of documentautorisatie. Bestaande foutcontracten blijven gelden. |
| `scripts/n8n-orchestrator-tool-policy.js` | Selectie én aanroep bewaken het actuele bibliotheekbeleid. `TOOL_DISABLED` en `CONFIG_UNAVAILABLE` zijn gedeelde codes; de uitleg mag niet beweren dat altijd de handleiding uitstaat. |
| `services/admin-overlay/admin/lib/document-library-routes.js` | Adminsessie, herkomst en sessiegebonden CSRF gaan vóór schrijfacties; bodyvorm, lengte en gezamenlijke bytecapaciteit zijn begrensd. Verwijderen vereist document-id-bevestiging. Tool- en ingestieroutes hebben afzonderlijke vertrouwde authenticatie en functiegrenzen. Onverwachte exceptions krijgen een vaste algemene servicecode, geen exceptiontekst. |
| `services/admin-overlay/admin/lib/document-library.js` | Alleen expliciete backend-allowlistcodes worden doorgegeven; overige foutresponsen worden `BACKEND_REJECTED`. Redirects, ongeldige/te grote responsen en transportfouten leveren vaste upstreamcodes. De bounded ingestieprojectie geeft geen bronbytes of providerdetails door. |
| `services/admin-overlay/admin/lib/orchestrator-config.js` | Featurevelden moeten bekende booleans zijn. Een ongeldige configuratie is niet hetzelfde als een uitgeschakelde functie. Dynamische veldvalidatie blijft algemene configuratiefoutdekking, geen inventaris van willekeurige veldwaarden. |
| `services/admin-overlay/admin/server.js` | Bibliotheekroutes zijn vóór globale parsers geregistreerd. De legacy-configwriter mag de nieuwe CSRF/herkomstgrens niet omzeilen. Mislukte publicatie is geen bevestiging dat nieuw beleid actief is. |

## Catalogusbesluiten

- Nieuwe categorie **Centrale documentbibliotheek** vereist capability
  `document_library`, niet `upload`, en verwijst naar `tools-document-library`.
- Specifieke Nederlandse uitleg behandelt verouderde versies, ontbrekende of
  ingetrokken publicaties, geweigerde vervanging van mapbronnen, tombstones,
  retry-/verwijderbevestiging, uploadvoorwaarden, capaciteit en veilige
  aanvraagvalidatie. Een fout is nooit een leeg succesvol zoekresultaat.
- De extractor leest nu de letterlijke `LibraryError`-codes en de twee expliciete
  client-allowlists. Dit is brongebaseerde dekking, geen inventarisatie van
  willekeurige backendtekst. De fingerprintgate blijft actief.
- Een allowlist is op zichzelf **geen bewijs van actieve bereikbaarheid**.
  Bijvoorbeeld `upload_too_large`, `invalid_document` en `empty_extracted_text`
  zijn conservatieve contractvermeldingen; sommige backendpaden gebruiken andere
  codes en komen via de gateway als algemene `BACKEND_REJECTED` terug. De review
  verandert die runtimeprojectie niet en verzint geen specifieke diagnose.
- `summary_failed`, `invalid_summary_response`, `processing_timeout`,
  `version_superseded`, `invalid_blob`, `unsafe_blob`, `empty_extracted_text`,
  `too_many_passages` en `processing_failed` zijn vaste interne ingestiecodes in
  de verborgen conservatieve bijlage, geen afzonderlijke algemene chatmeldingen.
  Bij mislukte vervanging kan een eerdere actieve publicatie behouden blijven;
  controleer de daadwerkelijke publicatie en retry-status.
- Gebruiker/operator meldt onderdeel, tijdstip, tijdzone en vaste code, nooit
  volledige bronbestanden, interne URL's, cookies, CSRF-tokens, servicesleutels of
  ruwe modelresponsen. Bij capaciteit of beveiligingsweigering worden grenzen,
  bronstatus, tombstones of toegangscontroles niet omzeild.
- `AUTH_NOT_CONFIGURED` betreft ontbrekende vertrouwde serviceauthenticatie,
  niet een verlopen gebruikerssessie. Opnieuw aanmelden of een sleutel in
  toolinvoer plaatsen is geen herstel van serverconfiguratie.
- Historische artikel-id's en de gepinde LibreChat-upstreaminventaris blijven
  behouden. Er is geen nieuwe upstreamrelease of verse upstreambroncontrole
  geclaimd. De generator schrijft beide defaults uit dezelfde catalogus.

## Aanvullende full-read bronreview — 2026-12-02

- Backend config: invalid_full_read_limit is een interne start/configuratiediagnose;
  geen gebruikersinstelling of modelcontextfout. Het plafond is 400000 Unicode-tekens.
- Backend retrieval: FULL_DOCUMENT_TOO_LARGE is een actief HTTP-413-contract met
  veilige numerieke omvang/limiet, zonder tekst. invalid_full_document betreft
  ongeldige/gegapte opslag en blijft een verborgen interne diagnose; geen gedeeltelijk succes.
- Backend API: alleen read_full met document_id en version_id is toegevoegd;
  authenticatie, publicatiegrens, dubbele/ongekende sleutels blijven fail-closed.
- Gateway client/routes: uitsluitend vaste FULL_DOCUMENT_TOO_LARGE en gevalideerde
  numerieke velden worden doorgegeven, nooit ruwe tekst of backenddiagnostiek.
  Bestaande gedeelde upstream/config/policycodes behouden hun generieke uitleg.
- Gateway pure validator/n8n formatter: DOCUMENT_LIBRARY_INVALID_RESPONSE betekent
  geen complete betrouwbare bronrespons. Volledigheid, versie, Unicode-lengte,
  passageaantal/IDs/bereiken en budget worden vóór succes gecontroleerd.
- Workflow prompt/manual source: volledige documentvraag gebruikt catalog gevolgd
  door read_full; korte ingestiesynopsis of top-k is geen volledige bron. Een
  limietweigering betekent niet volledig geladen, en de bound is geen contextgarantie.
- Catalogus: capability document_library en bestaande stabiele IDs blijven behouden.
  Specifieke Nederlandse FULL_DOCUMENT_TOO_LARGE-uitleg behandelt deelreads en
  eerlijk ontbrekende volledigheid. Geen nieuwe upstreambroncontrole geclaimd.

## Voorgeschreven verversing na review

Uitvoeren vanuit de repositoryroot, pas **na** bovenstaande beoordeling:

```sh
python scripts/manual-error-inventory.py --update
python scripts/build-manual-content.py
python scripts/build-manual-content.py --check
python scripts/manual-error-inventory.py
```

De laatste twee opdrachten blijven read-only gates. Regressies controleren
letterlijke codes, allowlistdekking, capabilityselectie, conservatieve interne
classificatie en drift-detectie; regenereren is geen vervanging van deze review.

## Publieke suitegrens

De publieke runner selecteert nu de zes synthetische Node-suites voor Adminroutes,
server, UI, invocation guard, retrieval en ingestie plus expliciete discovery van
`tests/document_library`. De ingestietests starten alleen lokale Python- en
stubprocessen binnen de geïsoleerde testcontainer. Python is alleen toegevoegd
aan de tijdelijke Admin-dependencyimage, niet aan de deploymentrecipe.
De echte Docker-runtimeharness en n8n-library-smokeharnesses worden niet door deze
selectie gestart. Alleen de bestaande publieke runner mag zijn bestaande
geïsoleerde LibreChat/n8n/proxycontracten uitvoeren.

De nieuwe publieke selectie vond tevens twee echte feature-/testproblemen:
de ingestiegenerator had nog platformafhankelijke function-source-line-endings
en de retrievaltest vereiste een absoluut checkout-local dependencypad.
De ingestiegenerator normaliseert nu alleen zijn ingebedde function-source naar
LF, met een LF/CRLF-reproduceerbaarheidsregressie en een gericht vernieuwde export.
De retrievaltest gebruikt de normale Admin-module-resolver, zodat dezelfde
geïnstalleerde dependencies via de checkout of de dependencyimage bruikbaar zijn.
Geen toolcontract, credentials, broninhoud of deploymentworkflow is gewijzigd.
Documentatieafhankelijkheden van de nieuwe configuratietests staan expliciet in
de publieke snapshotallowlist; ontbrekende bestanden worden niet als skip verborgen.

Exacte validatieopdrachten en resultaten staan in
[document-library-validation.md](document-library-validation.md).
