# Handleiding: afgeronde implementatie en acceptatie

## Aanvullingen op de eerste concept-PR

De oorspronkelijke open implementatiepunten zijn ingevuld: gebruikersgebonden agentcontext, configuratieafhankelijke optionele bronuitleg en de daadwerkelijke CI-harnessfout. De eerdere reviewrapporten blijven historisch bewijs van de aanvankelijk beperkte versie; deze oplevering en het bijgewerkte [API-contract](configurable-manual.md) beschrijven de huidige werking.

De inhoud bestaat uit **13 hoofdstukken, 58 onderwerpen en 694 foutartikelen**, met **852 bronvermeldingen uit 265 artifacts**. De technische/aanvullende bijlage blijft standaard verborgen. Hoofdstukken, onderwerpen, foutcategorieën en afzonderlijke artikelen blijven configureerbaar via hetzelfde model en dezelfde admin-/scriptpublicatie.

## Vertrouwde agentcontext

1. De [native koppeling](../scripts/librechat-manual-context-preload.js) draait in LibreChat en wacht op de native requestconfiguratie. Alleen het geconfigureerde orchestratorendpoint met de vaste interne bridgebestemming krijgt een bewijs, en alleen als de gepubliceerde handleiding en agenttoegang actief zijn. Een ontbrekende of uitgeschakelde handleiding voegt geen autoriteitsreads aan gewone chats toe.
2. De [requestautoriteit](../scripts/manual-request-authority.js) verifieert de originele access-tokencontext via de native API en maakt twee willekeurige opaque waarden. Geen gebruiker, rol, token of documentinhoud wordt in die waarden gecodeerd. Het originele access-token blijft uitsluitend in de begrensde native geheugenmap. Van cookies worden alleen de native OpenID-strategieselectors bewaard, niet het refresh-token.
3. De [bridgekoppeling](../scripts/bridge-manual-context-preload.js) gebruikt uitsluitend deze transportheaders, niet bodyvelden of modeltekst. De waarden worden uit de inkomende headers verwijderd en bij logging gemaskeerd. De bridge voegt een eigen willekeurige binding toe; één native bewijs kan aan precies één bridge-aanvraag worden gebonden. Het bewijs wordt alleen in de interne webhookheaders doorgegeven, niet in modelberichten of de JSON-/multipartinhoud.
4. Beide agentroutes geven de drie transportwaarden via niet-AI-configureerbare workflowmapping door aan de handleiding-subworkflow. De echte n8n-tool heeft alleen het leesverzoek in zijn modelschema. Modelargumenten kunnen geen handle, binding, gebruiker of rechten overschrijven.
5. De backend vraagt bij iedere handleidingcall de private native resolver om actuele identiteit, rol, functies en promptrechten. Dezelfde compiler filtert browser- en agentpassages. Alleen de gepubliceerde toegestane tekst en exacte passagebestemming komen terug bij het model; niet de credentials of autorisatievelden.

Bewijzen vervallen na drie minuten, bij het sluiten/annuleren van de originele native response of na de begrensde gebruikslimiet. De geheugenmap is maximaal 2.000 aanvragen groot. Een andere requestbinding, opnieuw binden, verkeerde servicecredential, gewijzigde identiteit of niet meer geautoriseerd access-token wordt geweigerd. Provider-/transportretries die een reeds gebonden bewijs opnieuw proberen te gebruiken krijgen geen stilzwijgende tweede binding; de gebruiker kan een nieuwe native aanvraag starten.

De resolver luistert uitsluitend op containerpoort **3091**, zonder hostpublicatie, en vereist de bestaande interne servicecredential. Het publieke applicatiepad en de managementproxy bieden geen resolverroute. Dit blijft een servicevertrouwensgrens: de interne credential en containernetwerken moeten beschermd blijven. Een gecompromitteerde server is geen door deze feature opgeloste dreiging.

## Gekoppelde bronnen en optionele functies

Het hoofdstuk **Gekoppelde bronnen** volgt de actuele gecompileerde mogelijkheden en zichtbaarheid. Het bevat toegestane documentuitleg, NOS, L1 Nieuws, OpenBesluitvorming en optioneel TOPdesk, zonder privébestandsnamen, interne credentials of broninstellingen te publiceren.

De [configuratieadapter](../services/admin-overlay/admin/lib/manual-features.js) leest de expliciet gemounte orchestratorconfiguratie: alleen een actieve, niet-gearchiveerde workflow met een ingeschakelde verbonden zoektool geldt als geconfigureerd. TOPdesk vereist bovendien de bestaande productopt-in. Transcriptieuitleg volgt de bestaande ingeschakelde appconfiguratie. Deze informatie is **geen provider-healthcheck**, geen garantie over indexdekking en geen toekenning van toegang tot kennisartikelen. De bestaande TOPdesk-retrievalcontrole blijft zelf verantwoordelijk voor de geverifieerde persoonlijke bronautorisatie.

Wijzig configuratie en geïmporteerde workflow samen volgens de normale releaseprocedure; een handmatige wijziging uitsluitend in een live n8n-editor wordt niet vanzelf naar het gemounte configuratiebestand teruggeschreven. De handleiding zegt daarom expliciet “geconfigureerd”, niet “bewezen permanent gezond”. De admin kan ieder brononderwerp aanvullend verbergen.

## Installatie en beheer

- De standaard Compose-configuratie mount de native/bridgekoppelingen read-only en geeft dezelfde interne credential door. De gebruikerscontextkoppeling staat standaard aan; de **handleiding zelf blijft standaard uit**. Uitschakelen van de contextkoppeling levert alleen de expliciet beperkte legacy algemene agentcontext, niet ongetoetste gebruikersrechten.
- Maak bij installatie de gewijzigde native, bridge, n8n en backendcontainers opnieuw aan via de gebruikte Compose-entrypoint. Een gewone restart laadt geen gewijzigde containeromgeving of mounts.
- Importeer/publiceer de bijgewerkte orchestrator- en handleidingleesworkflow volgens de bestaande n8n-versieprocedure. De verborgen transportmapping moet ook in de werkelijk actieve workflow aanwezig zijn. Inhoudswijzigingen daarna vereisen geen workflowherimport.
- Voor footer/menu/mobiele native slots blijft de [gedocumenteerde optionele native build](manual-frontend.md) nodig. De no-fork runtimekoppeling voor agentcontext staat los van die frontendbuild.
- Publiceer de gewenste handleiding via admin of script, controleer het gekozen profiel en de organisatiegegevens en kies expliciet het automatische-openenbeleid. De standaard blijft nooit automatisch openen.
- Gebruik de [bestaande veilige publicatie-/rollbackprocedure](configurable-manual.md) voor inhoud. Resolverhandles zijn tijdelijk geheugen en worden nooit naar publieke bestanden of private publicatiehistorie geschreven.

## Gevalideerde eindstaat

De complete publieke regressierunner is opnieuw uitgevoerd in gesanitiseerde tijdelijke snapshots en netwerkgeïsoleerde officiële componentimages. Alle groepen hebben nul fouten:

| Groep | Geslaagd | Expliciete skips |
| --- | ---: | ---: |
| Gepinde LibreChat-/publieke bronregressies | 271 van 275 | 4 |
| Exact gepinde bridgecontracten | 5 van 5 | 0 |
| Gelockte admin-/handleiding-/utilitysuite | 133 van 140 | 7 componentafhankelijke nativecontracten |
| Echte gepinde n8n-toolcontracten | 10 van 10 | 0 |
| Python/configuratie/proxy | 72 van 72 | 0 |
| Handleiding-/editorbrowser | 29 scenario’s | 0 |
| Volledige native browser | 5 scenario’s | 0 |

De native middleware en de echte clientinitialisatie zijn aanvullend in de gepinde LibreChat-runtime getest: de laatste gerichte vijf-contractselectie slaagde zonder skips en bevestigt de uitgaande transportheaders. De nieuwe requestautoriteits-/pariteits-/configuratietests slagen ook afzonderlijk. Groepsaantallen niet optellen bij overlappende gerichte runs of oudere rapporten.

De tests bewijzen onder meer header-only transport met de echte bridge, verborgen inputmapping met de echte n8n-tool, actuele rechten, gebruikersisolatie, geweigerde vervalsing/replay, verval, private tokenopslag, browser-/agentpassagepariteit, hiërarchische uitschakeling, configuratieafhankelijk bronoverzicht, native footer/mobiele toegang, veilige print en behoud van gesprekstoestand. De CI-harness gebruikt nu de systeemtempmap in plaats van een niet bestaande/onbeschrijfbare map in de read-only bronmount.

## Normale live-testgrenzen

Er is geen productie uitgerold, geen live Entra-account of werkelijke LLM-provider gebruikt en geen formele WCAG-/juridische/privacycertificering geclaimd. Native browserauth/API en componentautoriteiten zijn synthetisch; de echte native frontend, bridge- en n8n-toolmodules worden wel uitgevoerd. OS-printeruitvoer, schermlezerhardware en een deploymentgebonden aanmeld-/modelsmoke blijven controles voor de normale uitrol, geen ontbrekende featureimplementatie.

De PR wordt alleen gereed voor review gemaakt nadat de gepushte eindcommit ook de GitHub-regressies doorstaat. Dit is geen merge- of productieactivatiebesluit.
