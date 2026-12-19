# GovChat-NL en de Archiefwet

Dit document is voor de archivaris, de informatiebeheerder en de FG. Het beschrijft welke informatie GovChat-NL bewaart, hoe lang, of die informatie archiefbescheiden kan zijn, wat de medewerker zelf vastlegt en wat de organisatie zelf moet regelen. Gebruik het naast de [DPIA](dpia.md). Wat per organisatie verschilt, staat als *[invullen: …]*.

Dit is een startpunt, geen juridisch advies. De organisatie stelt de waardering en de selectielijst vast met haar archivaris.

Nagelopen voor versie: 26.12.0

## Het wettelijk kader

- De **Archiefwet 2026** (Stb. 2026, 149) vervangt de Archiefwet 1995. De wet treedt in werking op **1 januari 2027**. Controleer de actuele tekst en datum op [wetten.overheid.nl](https://wetten.overheid.nl).
- De wet vraagt een overheidsorgaan zijn informatie vanaf het ontstaan goed te beheren, te bepalen wat blijvend wordt bewaard en wat na een termijn wordt vernietigd, en na afloop van de termijn passende maatregelen te treffen om te vernietigen.
- De **overbrengingstermijn** naar een archiefbewaarplaats gaat in beginsel van 20 naar **10 jaar**, voor documenten die vanaf 1 januari 2027 ontstaan of worden ontvangen. Voor documenten van vóór die datum blijft het overgangsrecht 20 jaar.
- Een **selectielijst** onder de Archiefwet 1995 geldt onder de nieuwe wet als **selectiebesluit**. Een bestaande selectielijst (bijvoorbeeld voor provincies of gemeenten) blijft dus bruikbaar.
- Voor de metagegevens is **MDTO** (Metagegevens voor duurzaam toegankelijke overheidsinformatie) van het Nationaal Archief de standaard. GovChat-NL levert MDTO 1.0.

## Uitgangspunt: een werkomgeving, geen archief

GovChat-NL is een hulpmiddel om te schrijven, samen te vatten, te vertalen en uit te zoeken. Het is geen systeem om informatie in vast te leggen. Daarom:

1. **Bewaart GovChat-NL kort.** Alles wordt na een vaste, instelbare termijn automatisch verwijderd (zie de tabel hieronder).
2. **Legt de medewerker vast wat moet blijven.** Hoort een gesprek, uitwerking of casus bij een zaak, besluit of dossier, dan downloadt de medewerker het als *pakket voor het archief* en legt dat vast in het DMS. Het pakket bevat MDTO-metagegevens, zodat het DMS of e-depot het kan opnemen. Zie [Archief en bewaartermijnen](../archief.md).
3. **Verantwoordt GovChat-NL de vernietiging.** Elke opruimronde staat in een verantwoording met aantallen per soort, termijn en grensdatum, zonder inhoud. De beheerder downloadt die en legt haar vast in het DMS.

Het resultaat van het werk (een brief, nota, notulen of advies) komt altijd in het DMS terecht, zoals bij elk ander hulpmiddel. De ruwe gesprekken in GovChat-NL zijn dan **tijdelijke werkgegevens**: ondersteunend materiaal dat na korte tijd mag worden vernietigd, mits wat ertoe doet in het DMS staat.

## Per soort gegevens

| Gegevens | Kan archiefbescheiden zijn? | Standaardtermijn in GovChat-NL | Wat de medewerker doet | Voorstel voor de selectielijst |
| --- | --- | --- | --- | --- |
| Gesprekken met de assistent | Ja, als het gesprek bijdraagt aan een besluit, advies of dossier | 30 dagen na het laatste bericht | **Bewaren voor het archief** boven het gesprek, en vastleggen in het DMS | Werkgegevens: vernietigen na korte termijn. Vastgelegde gesprekken volgen de categorie van het dossier |
| Bestanden die gebruikers uploaden | Nee: kopie van een document dat elders is ontstaan | 30 dagen | Het origineel staat al in het DMS of de mail | Kopie, niet zelfstandig te waarderen |
| Prompts in de promptbibliotheek | Nee: hulpmiddel, geen inhoud van een taak | 730 dagen na de laatste wijziging | Niets | Ondersteunend |
| Gemaakte afbeeldingen | Zelden; alleen als ze in een stuk worden gebruikt | 30 dagen | Afbeelding opnemen in het stuk dat in het DMS komt | Volgt het stuk |
| Transcripties en uitwerkingen (zoals notulen) | Ja: vastgestelde notulen en verslagen | 30 dagen, de medewerker kan tot 365 dagen kiezen | Exporteren **Voor het archief** en de vastgestelde versie in het DMS leggen | Notulen volgen de categorie van het overleg. De opname en het ruwe transcript zijn werkgegevens |
| Beleidskompas-casussen | Ja, als de casus leidt tot een advies of besluit | 30 dagen (het is een gesprek) | **Bewaren voor het archief** boven de casus | Volgt het beleidsdossier |
| Versimpelaar, Vertaler, Anonimiseren | Nee: bewerkingen van een tekst die elders is ontstaan; het resultaat komt in het DMS | 30, 30 en 14 dagen | Resultaat opnemen in het stuk | Werkgegevens |
| Office-bestanden en datasets van de assistent | Nee: tussenproduct | 24 uur | Downloaden en in het DMS leggen als het een eindproduct is | Werkgegevens |
| Logboeken (wijzigingslogboek, foutregister, n8n) | Ja, als verantwoording van het beheer | Zie de [DPIA](dpia.md) | Niets | Categorie voor beheer van informatiesystemen *[invullen]* |
| Verantwoording van vernietiging | Ja | Blijft staan tot de beheerder haar weghaalt | De beheerder downloadt haar per jaar en legt haar vast | Categorie voor verklaringen van vernietiging *[invullen]* |

*[invullen: de selectielijst of het selectiebesluit van de organisatie, de categorie voor tijdelijke werkgegevens en de bijbehorende termijn. Vul de naam en de categorie ook in GovChat Admin in, onder Archief en bewaartermijnen; ze komen dan in de metagegevens en in elke regel van de verantwoording.]*

De standaardtermijnen kunnen per installatie anders zijn. De actuele waarden staan in GovChat Admin onder **Archief en bewaartermijnen** en op de pagina's van de apps. Het [bewaarbeleid](../retention-policy.md) beschrijft precies wat als leeftijd telt.

## Wat de medewerker moet weten

Neem dit op in de instructie of de handleiding voor medewerkers:

- GovChat-NL verwijdert gesprekken en uitwerkingen automatisch na de bewaartermijn. Het is geen archief.
- Hoort iets bij een zaak, besluit of dossier, gebruik dan **Bewaren voor het archief** (gesprek of casus) of **Exporteren > Voor het archief** (Transcriptie), en leg het pakket vast in het DMS.
- Antwoorden van AI kunnen fouten bevatten. Leg bij voorkeur het gecontroleerde eindproduct vast, en het gesprek alleen als de totstandkoming ertoe doet.

## Wat de organisatie zelf regelt

| Onderwerp | Wat te doen |
| --- | --- |
| Waardering | Stel met de archivaris vast onder welke categorie de werkgegevens in GovChat-NL vallen, en welke termijn daarbij hoort. Pas zo nodig de bewaartermijnen aan in GovChat Admin |
| Opname in het DMS | Bepaal hoe medewerkers een pakket vastleggen (handmatig, via een importmap of een koppeling) en of het DMS de MDTO-metagegevens overneemt. *[invullen]* |
| Openbaarheid | GovChat-NL zet de beperking van het gebruik op *Nog niet bepaald*. Het DMS of de informatiebeheerder bepaalt de openbaarheid |
| Verklaring van vernietiging | Download de verantwoording periodiek (bijvoorbeeld per jaar) en leg haar vast als verklaring van vernietiging, volgens het eigen beleid. *[invullen: wie dat doet en hoe vaak]* |
| Back-ups | Wat uit GovChat-NL is verwijderd, kan nog in een back-up staan. Stel een bewaartermijn voor back-ups in. Zie [Back-up en herstel](../back-up-en-herstel.md) |
| Andere opslag | LiteLLM, Redis, zoekindexen en leveranciers vallen buiten de opruimtaak. Zie [Wat dit beleid niet dekt](../retention-policy.md#wat-dit-beleid-niet-dekt) |
| Afwijkend beleid | Moet een soort gegevens langer of korter blijven, pas dan de termijn aan in GovChat Admin. Een kortere termijn geldt vanaf de volgende opruimronde voor alles wat ouder is |

## Aantonen

Een informatiebeheerder kan met GovChat-NL laten zien:

- **welke informatie GovChat-NL bewaart en hoe lang**: de tabel hierboven, de DPIA en de pagina Archief en bewaartermijnen in GovChat Admin, met per termijn waar de waarde vandaan komt;
- **dat wat bewaard moet blijven naar het DMS kan**: de knop *Bewaren voor het archief* en de export *Voor het archief*, met MDTO-metagegevens die zijn gecontroleerd tegen het XML-schema van het Nationaal Archief;
- **dat elke vernietiging achteraf te verantwoorden is**: de verantwoording per opruimronde, te downloaden als CSV of JSON, met termijn, grensdatum, aantal, selectielijst en categorie. Een wijziging van een termijn staat in het [wijzigingslogboek](../wijzigingslogboek.md).
