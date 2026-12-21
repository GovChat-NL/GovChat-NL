# Governance van GovChat-NL

GovChat-NL wordt door meerdere overheidsorganisaties gebruikt en samen ontwikkeld. Dit document legt vast wie wat beslist, hoe je maintainer wordt, hoe grote wijzigingen worden besproken en hoe de roadmap tot stand komt.

Er zijn twee lagen:

- **De stuurgroep** van deelnemende overheidsorganisaties bepaalt de koers: de architectuur, de kernwaarden, de kwaliteitsnormen en wie er toetreedt. Elke organisatie heeft één stem. De regels voor de stuurgroep (quorum, stemmen, toetreden en uittreden) en de huidige leden staan op de website bij [governance](https://govchat-nl.github.io/docs/visie/governance).
- **De maintainers** zorgen voor de dagelijkse ontwikkeling in deze repository: ze beoordelen en mergen pull requests, houden de kwaliteit op peil en brengen releases uit. Dit document beschrijft vooral die laag.

Waar dit document en het stuurgroepreglement op de website elkaar tegenspreken, geldt het stuurgroepreglement.

## Rollen

| Rol | Wie | Wat je doet | Rechten op GitHub |
|---|---|---|---|
| **Gebruiker** | Iedere organisatie of persoon die GovChat-NL installeert of gebruikt | Vragen stellen, fouten melden, wensen indienen, meedoen aan bijeenkomsten | Geen extra rechten nodig |
| **Bijdrager** | Iedereen die een pull request, review of documentatie levert, ook leveranciers en externe ontwikkelaars | Werk aanbieden via een pull request naar `dev`, volgens [CONTRIBUTING.md](CONTRIBUTING.md) en [AGENTS.md](AGENTS.md) | Een fork, of op verzoek schrijfrechten op eigen branches (zoals het team van Súdwest-Fryslân, zie [#43](https://github.com/govchat-nl/govchat-nl/issues/43)) |
| **Maintainer** | Een bijdrager die door de maintainers is aangenomen, per onderdeel | Pull requests beoordelen en mergen naar `dev`, issues sorteren, releases uitbrengen, nieuwe bijdragers helpen | Mergen naar `dev` en `main` voor de onderdelen in [MAINTAINERS.md](MAINTAINERS.md) |
| **Beheerder van de GitHub-organisatie** | Minstens twee mensen, bij voorkeur van verschillende organisaties | Leden en teams beheren, instellingen en geheimen van de repositories | Eigenaar van de organisatie `GovChat-NL` |

De maintainers per onderdeel, met de organisatie waarvoor ze werken, staan in [MAINTAINERS.md](MAINTAINERS.md). In [`.github/CODEOWNERS`](.github/CODEOWNERS) staat wie van hen bij elke pull request automatisch een reviewverzoek van GitHub krijgt. Dat zijn alleen de maintainers die dat willen; de anderen vraag je zelf om een review.

## Maintainer worden

Een bijdrager kan maintainer worden als hij of zij:

1. over een periode van minstens drie maanden regelmatig heeft bijgedragen, bijvoorbeeld met vijf of meer gemergede pull requests of reviews die het werk merkbaar beter maakten;
2. de [werkregels](AGENTS.md), de [gedragscode](CODE_OF_CONDUCT.md) en de [kernwaarden](https://govchat-nl.github.io/docs/visie/wat-is-govchat-nl#kernwaarden) onderschrijft;
3. werkt bij of namens een organisatie die in de stuurgroep zit. Die organisatie stemt in met de tijd die de maintainer eraan besteedt.

Zo gaat het:

1. Een maintainer draagt de bijdrager voor in een issue met het label `governance`, met de onderdelen waarvoor de bijdrager maintainer wordt.
2. De andere maintainers hebben twee weken om te reageren. Zonder bezwaar is de bijdrager aangenomen. Bij bezwaar beslissen de maintainers in het eerstvolgende roadmapoverleg.
3. De nieuwe maintainer wordt toegevoegd aan [MAINTAINERS.md](MAINTAINERS.md), via een gewone pull request. Wil de nieuwe maintainer bij elke pull request automatisch een reviewverzoek krijgen, dan komt de naam ook in `CODEOWNERS`. De stuurgroep krijgt daarvan bericht.

### Stoppen als maintainer

Een maintainer kan op elk moment stoppen door dat in een issue te melden. Wie zes maanden niets heeft beoordeeld of bijgedragen, wordt gevraagd of hij of zij door wil. Zonder antwoord binnen een maand vervallen de rechten en komt de naam onder **Oud-maintainers** in [MAINTAINERS.md](MAINTAINERS.md). Terugkomen kan via dezelfde weg als hierboven, zonder de wachttijd van drie maanden.

Stopt een organisatie met de stuurgroep, dan blijven haar maintainers maintainer tot er een opvolger is, met een maximum van drie maanden. Daarna gelden ze als bijdrager, tenzij een andere deelnemende organisatie hen voordraagt.

## Hoe besluiten vallen

De meeste besluiten vallen in een pull request of issue, zonder vergadering.

| Besluit | Wie beslist | Hoe |
|---|---|---|
| Een gewone pull request mergen naar `dev` | Een maintainer van het onderdeel | Alle checks groen en goedgekeurd door een maintainer die het werk niet zelf schreef. Niemand merget eigen werk zonder review. |
| Een release uitbrengen (`dev` naar `main`) | De maintainers | Volgens [Versies en releases](docs/releases.md). De stap die de release maakt, vraagt goedkeuring van een tweede maintainer. |
| Een grote wijziging | De maintainers, na een RFC | Zie [Grote wijzigingen: het RFC-proces](#grote-wijzigingen-het-rfc-proces). |
| De volgorde op de roadmap | Het roadmapoverleg | Zie [De roadmap](#de-roadmap). |
| Architectuur, kernwaarden, licentie, dit document | De stuurgroep | Volgens het stuurgroepreglement, met één stem per organisatie. |

Maintainers werken met **stilzwijgende instemming**: een voorstel gaat door als niemand binnen een redelijke termijn bezwaar maakt. Wie bezwaar maakt, legt uit waarom en doet een alternatief voorstel. Komen de maintainers er samen niet uit, dan gaat het onderwerp naar het roadmapoverleg, en als het de koers raakt naar de stuurgroep.

Een beveiligingsfix mag sneller: één maintainer mag hem mergen zonder wachttijd, en een tweede maintainer beoordeelt hem achteraf. Zie [SECURITY.md](SECURITY.md).

## Grote wijzigingen: het RFC-proces

Een grote wijziging bespreken we eerst, voordat iemand er veel werk in steekt. Een RFC (*request for comments*) is een issue waarin je het voorstel beschrijft en om reacties vraagt. [RFC #39](https://github.com/govchat-nl/govchat-nl/issues/39) over een kleine kern met losse functionaliteiten is een voorbeeld.

Een RFC is nodig bij:

- een nieuw onderdeel in de stack (een nieuwe container, database of dienst van een andere partij);
- een wijziging die een beheerder dwingt iets te doen bij het bijwerken, of die bestaande instellingen, workflows of gegevens onbruikbaar maakt;
- een wijziging in hoe gegevens, aanmelden, logging of geheimen werken;
- een andere licentie, of een afhankelijkheid met een licentie die gebruik beperkt;
- een wijziging in de werkwijze of in dit document.

Twijfel je, open dan een RFC. Een gewone wens of een nieuwe app die de bestaande afspraken volgt, heeft geen RFC nodig.

Zo gaat het:

1. **Voorstel.** Open een issue met het formulier **Een grote wijziging voorstellen (RFC)**. Beschrijf het probleem, het voorstel, de alternatieven en wat het betekent voor organisaties die GovChat-NL al draaien.
2. **Bespreken.** Iedereen kan reageren. Het voorstel staat minstens twee weken open.
3. **Besluiten.** De maintainers besluiten, zo mogelijk met instemming van alle betrokkenen. Raakt het voorstel de architectuur of de kernwaarden, dan beslist de stuurgroep. Het besluit en de reden komen als reactie in het issue, met het label `rfc: aangenomen` of `rfc: afgewezen`.
4. **Bouwen.** Het werk volgt via gewone pull requests die naar de RFC verwijzen.

## De roadmap

De [roadmap op de website](https://govchat-nl.github.io/docs/visie/roadmap) komt uit het GitHub Project van de community. Iedereen kan een wens of nieuwe functionaliteit indienen met een [issueformulier](https://github.com/govchat-nl/govchat-nl/issues/new/choose). De volgorde wordt bepaald in het roadmapoverleg.

### Het roadmapoverleg

- **Elk kwartaal**, in de maand vóór een release: in februari, mei, augustus en november. Zo past het bij het [releaseritme](docs/releases.md#het-ritme). De stuurgroep vergadert elke maand; in die maanden is het roadmapoverleg het openbare deel van dat overleg.
- **Online en openbaar.** Alle deelnemende organisaties zijn welkom, en ook andere gebruikers en bijdragers. Het overleg valt samen met de [community-bijeenkomst](https://govchat-nl.github.io/docs/community/bijeenkomsten), met een demo van wat nieuw is.
- **De agenda** staat twee weken vooraf in een issue met het label `roadmapoverleg`. Wie een onderwerp wil inbrengen, reageert daar.
- **Wat er gebeurt.** We kijken naar wat in het vorige kwartaal klaar is gekomen, bespreken open RFC's en kiezen welke items naar *Nu* en *Hierna* gaan. Wensen met veel reacties, of waar een organisatie zelf aan wil bouwen, krijgen voorrang.
- **De notulen** komen binnen twee weken op de website, zonder persoonsgegevens: alleen organisaties en besluiten.

Besluiten die de stuurgroep moet nemen, worden in het roadmapoverleg voorbereid en daarna in een stuurgroepvergadering genomen.

## Samenwerken tussen organisaties

- **Kosten.** Elke organisatie betaalt haar eigen inzet: de tijd van haar medewerkers en de inhuur die zij zelf doet. Gezamenlijke kosten, bijvoorbeeld voor een beveiligingsonderzoek of een bijeenkomst, verdelen de organisaties per geval, met een besluit van de stuurgroep.
- **Eigendom.** De code is van niemand in het bijzonder: alle bijdragen vallen onder de [EUPL-1.2](LICENSE) (of de licentie die [`REUSE.toml`](REUSE.toml) noemt). Een organisatie die bijdraagt, geeft daarmee niemand exclusieve rechten.
- **Doorgaan als een organisatie stopt.** Geen onderdeel mag afhangen van één organisatie. Daarom streven we naar minstens twee maintainers per onderdeel, van bij voorkeur verschillende organisaties, en minstens twee beheerders van de GitHub-organisatie van verschillende organisaties. Stopt een organisatie, dan draagt ze haar onderdelen over volgens [Stoppen als maintainer](#stoppen-als-maintainer).
- **Een neutrale beheerder.** De stuurgroep verkent of de [Foundation for Public Code](https://publiccode.net/) het rentmeesterschap (*stewardship*) van GovChat-NL kan doen. Tot die tijd beheert een van de deelnemende organisaties de GitHub-organisatie, zoals op de website staat.

## Dit document wijzigen

Een wijziging in dit document gaat via een RFC en een pull request. Hij geldt pas als de stuurgroep hem heeft aangenomen, volgens de regels voor het wijzigen van het governance-document op de website. Het besluit en de datum komen in de beschrijving van de pull request.
