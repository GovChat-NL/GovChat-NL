# BIO2-maatregelen: wat GovChat-NL afdekt en wat bij de organisatie blijft

De Baseline Informatiebeveiliging Overheid (BIO2) is gebaseerd op de beheersmaatregelen van ISO/IEC 27002:2022. Dit overzicht helpt de CISO bij de vraag welke maatregelen GovChat-NL als software zelf invult, welke gedeeld zijn en welke helemaal bij de organisatie liggen. De nummers zijn die van ISO/IEC 27002:2022; controleer ze tegen de BIO2-versie die je organisatie hanteert.

Er zijn drie soorten:

- **GovChat-NL**: de software regelt het, met de standaardconfiguratie.
- **Gedeeld**: GovChat-NL levert een voorziening, de organisatie moet die goed inrichten of bewaken.
- **Organisatie**: buiten de software, zoals hosting, back-ups, beleid en contracten.

Alleen maatregelen die voor GovChat-NL relevant zijn, staan hier. Vul per regel in hoe het bij jou is geregeld.

## Organisatorische maatregelen

| Nr. | Maatregel | Wie | Wat GovChat-NL doet | Organisatie *[invullen]* |
| --- | --- | --- | --- | --- |
| 5.9 | Inventaris van informatie en bedrijfsmiddelen | Gedeeld | Lijst van containers in [Containers](../services.md); overzicht van gegevens per functionaliteit in [AVG-verzoeken](../avg-verzoeken.md) | Opnemen in de eigen CMDB |
| 5.10 | Aanvaardbaar gebruik | Organisatie | Handleiding en waarschuwing onder de chatinvoer zijn in te stellen | AI-gebruiksregels voor medewerkers |
| 5.12 | Classificatie van informatie | Organisatie | | Welke informatie wel en niet in GovChat mag |
| 5.15 | Toegangsbeveiliging | Gedeeld | Aanmelden via de identiteitsprovider; [apps per groep](../toegang-tot-apps.md) af te schermen | Groepen en rechten beheren |
| 5.16 | Identiteitsbeheer | Organisatie | | In- en uitstroom in de identiteitsprovider |
| 5.17 | Authenticatie-informatie | Gedeeld | Geheimen alleen in `.env`, [één token per interne functie](../interne-tokens.md), beheerders met een eigen account via de identiteitsprovider | Wachtwoord van GovChat Admin, als dat nog aan staat, veilig beheren en wisselen |
| 5.18 | Toegangsrechten | Gedeeld | Gesprekken alleen zichtbaar voor de eigenaar; delen alleen op initiatief van de gebruiker | Periodieke controle van groepen |
| 5.19–5.22 | Informatiebeveiliging bij leveranciers | Organisatie | Alle modelverkeer via één koppeling (LiteLLM), modellen instelbaar | Verwerkersovereenkomst en beveiligingseisen voor de modelleverancier en hosting |
| 5.23 | Informatiebeveiliging bij gebruik van clouddiensten | Organisatie | | Keuze voor regio en dienst van het taalmodel |
| 5.24–5.28 | Beheer van incidenten | Organisatie | Logboeken van containers en het [wijzigingslogboek](../wijzigingslogboek.md); kwetsbaarheden melden via [SECURITY.md](../../SECURITY.md) | Incidentproces en meldplicht datalekken |
| 5.30 | ICT-gereedheid voor bedrijfscontinuïteit | Gedeeld | [Bijwerken met terugdraaien](../bijwerken.md); `make backup` en `make restore` voor een complete [back-up en herstel](../back-up-en-herstel.md) | Back-ups inplannen, versleutelen, buiten de server bewaren en het terugzetten oefenen |
| 5.31 | Wettelijke en contractuele eisen | Organisatie | Dit compliancepakket | DPIA, registratie, archivering |
| 5.33 | Bescherming van registraties | Gedeeld | Wijzigingslogboek van GovChat Admin zonder inhoud; begrensde grootte | Logboek langer bewaren via de eigen logvoorziening |
| 5.34 | Privacy en bescherming van persoonsgegevens | Gedeeld | [Bewaartermijnen](../retention-policy.md) met automatische opruiming; inzage en verwijdering via [AVG-verzoeken](../avg-verzoeken.md) | Termijnen vaststellen; back-ups en LiteLLM-registratie afdekken |

## Mensgerichte maatregelen

| Nr. | Maatregel | Wie | Wat GovChat-NL doet | Organisatie *[invullen]* |
| --- | --- | --- | --- | --- |
| 6.3 | Bewustwording, opleiding en training | Organisatie | [Rondleiding](../rondleiding.md) voor nieuwe gebruikers met controlevragen | Training over verantwoord AI-gebruik |

## Fysieke maatregelen

| Nr. | Maatregel | Wie | Wat GovChat-NL doet | Organisatie *[invullen]* |
| --- | --- | --- | --- | --- |
| 7.1–7.14 | Fysieke beveiliging | Organisatie | | Datacenter of hostingpartij |

## Technologische maatregelen

| Nr. | Maatregel | Wie | Wat GovChat-NL doet | Organisatie *[invullen]* |
| --- | --- | --- | --- | --- |
| 8.2 | Speciale toegangsrechten | Gedeeld | GovChat Admin luistert alleen op `127.0.0.1`. Beheerders kunnen aanmelden met hun eigen account en een [rol](../beheerders-en-rollen.md) per groep; het logboek noemt dan de beheerder. AVG-verzoeken alleen met volledig beheer | Groepen per rol toewijzen; het gedeelde wachtwoord uitzetten of streng beheren |
| 8.3 | Beperking van toegang tot informatie | GovChat-NL | Gesprekken, uploads en app-geschiedenis zijn per gebruiker afgeschermd | |
| 8.5 | Beveiligde authenticatie | Organisatie | Gebruikt de identiteitsprovider | MFA en beleid voor sessieduur |
| 8.7 | Bescherming tegen malware | Organisatie | Uploads worden alleen als tekst gelezen; macro's in Excel worden niet uitgevoerd ([uitleg](../macro-excel-uploads.md)) | Virusscanner op de server |
| 8.8 | Beheer van technische kwetsbaarheden | Gedeeld | Afhankelijkheden vastgezet en bijgehouden met Dependabot; images vastgezet op digest; beveiligingsscans in CI | Tijdig bijwerken naar een nieuwe versie |
| 8.9 | Configuratiebeheer | GovChat-NL | Configuratie in de repository; [migraties](../migraties.md) bij het bijwerken; [instellingen vergelijken](../instellingen-vergelijken.md) tussen servers | |
| 8.10 | Verwijderen van informatie | Gedeeld | Automatische opruiming en verwijdering per medewerker | Back-ups en opslag buiten GovChat |
| 8.12 | Voorkomen van gegevenslekken | Gedeeld | Geen databases of n8n op een publieke poort; afbeeldingen per gebruiker afgeschermd ([proxy](../nginx-security.md)) | Uitgaand verkeer van de server beperken |
| 8.15 | Logging | Gedeeld | Wijzigingslogboek; n8n bewaart alleen mislukte uitvoeringen; logbestanden worden geroteerd | Centrale logvoorziening en bewaartermijn |
| 8.16 | Monitoren | Gedeeld | [Statuspagina](../statuspagina.md) in GovChat Admin | Bewaking en alarmering |
| 8.20–8.22 | Netwerkbeveiliging en scheiding | Gedeeld | Interne Docker-netwerken; alleen de proxy is bedoeld voor gebruikers | Firewall en segmentatie rond de server |
| 8.24 | Gebruik van cryptografie | Gedeeld | Eigen sleutels van gebruikers versleuteld opgeslagen (`CREDS_KEY`) | TLS op de proxy, versleutelde opslag en back-ups |
| 8.25–8.29 | Veilige ontwikkeling en testen | GovChat-NL | Code review via pull requests, unittests, end-to-end tests van de hele keten, GitHub Actions vastgezet op commit | |
| 8.32 | Wijzigingsbeheer | Gedeeld | [Versies en releases](../releases.md) met wijzigingsoverzicht | Testomgeving en uitrolbesluit |

*[invullen: conclusie van de CISO, restrisico's en besluit]*
