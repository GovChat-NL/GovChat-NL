# Voorbeeld: toegankelijkheidsverklaring voor GovChat-NL

Dit is een voorbeeld dat een organisatie kan overnemen voor haar eigen installatie van GovChat-NL. Een overheidsorganisatie moet zo'n verklaring publiceren, in het [register van Logius](https://www.toegankelijkheidsverklaring.nl/). Het register heeft een eigen formulier; de onderdelen hieronder volgen de vragen van dat formulier. Vul alles tussen `[haken]` in.

Neem de status niet zomaar over. GovChat-NL wordt bij elke wijziging automatisch getoetst (zie [toegankelijkheid.md](toegankelijkheid.md)), maar een automatische toets is geen volledig onderzoek. Hoe je de status kiest, staat onder [De status kiezen](#de-status-kiezen).

---

## Toegankelijkheidsverklaring

[Naam organisatie] wil dat iedereen [naam van de installatie, bijvoorbeeld "GovChat"] kan gebruiken. Dat zijn het startscherm, de chat, de apps Versimpelaar, Vertaler, Anonimiseren, Transcriptie en Beleidskompas, en het beheerpaneel. Deze verklaring gaat over [adres, bijvoorbeeld https://chat.organisatie.nl] en is opgesteld op [datum].

### Status

[Naam installatie] voldoet [gedeeltelijk] aan de eisen. Zie [Wat nog niet goed werkt](#wat-nog-niet-goed-werkt).

### Hoe we de toegankelijkheid controleren

- **Automatisch, bij elke wijziging.** Elke nieuwe versie van GovChat-NL wordt getoetst met axe-core op de regels van WCAG 2.1 en 2.2 niveau A en AA die automatisch te controleren zijn. Daarbij lopen we met het toetsenbord door elk scherm om de zichtbare focus te controleren, en controleren we elk scherm op 320 pixels breed. Dat gebeurt in licht en donker thema en op een telefoon. Een wijziging met een ernstige bevinding laat die controle mislukken en wordt niet overgenomen.
- **Eigen onderzoek.** [Datum, door wie, welke schermen, welke hulpmiddelen. Bijvoorbeeld: "In januari 2027 hebben we de chat, de Vertaler en het beheerpaneel doorlopen met NVDA, met 400 procent vergroting en alleen met het toetsenbord."]
- **Onafhankelijk onderzoek.** [Naam onderzoeksbureau, datum, link naar het rapport. Of: "Nog niet uitgevoerd; gepland voor [maand jaar]."]

### Wat we hebben gedaan

- Alle velden, knoppen en links hebben een naam die een schermlezer voorleest.
- Alles werkt met het toetsenbord, en je ziet altijd waar je bent.
- De schermen passen op 320 pixels breed, zoals bij 400 procent vergroting, zonder horizontaal te scrollen.
- Licht en donker thema hebben genoeg kleurcontrast.
- Teksten zijn in gewone taal (B1) geschreven.
- [Eigen maatregelen van de organisatie, bijvoorbeeld de huisstijlkleuren getoetst op contrast.]

### Wat nog niet goed werkt

[Vul in wat uit je eigen onderzoek komt. Laat staan wat voor jouw installatie geldt.]

| Probleem | Gevolg | Wat we doen en wanneer |
|---|---|---|
| De chat is gebouwd op LibreChat, een open-sourceproduct van derden. Niet alle onderdelen daarvan zijn getoetst of op te lossen door [naam organisatie]. | [Bijvoorbeeld: het menu met eerdere gesprekken is lastig met een schermlezer.] | We melden problemen bij de makers van LibreChat en nemen een nieuwe versie over zodra die het oplost. |
| Antwoorden van de assistent worden door een taalmodel geschreven. | Een antwoord kan een lange tabel of moeilijke woorden bevatten. | Vraag de assistent om het korter of eenvoudiger te zeggen. De Versimpelaar zet een tekst om naar B1. |
| Een document dat je zelf uploadt, wordt niet toegankelijker gemaakt. | Een gescande PDF zonder tekstlaag is voor een schermlezer niet leesbaar. | [Bijvoorbeeld: gebruik het origineel in plaats van een scan.] |

### Uitzonderingen

[Alleen als je een beroep doet op onevenredige last. Leg uit waarom, en wat je in de tussentijd doet. Of: "Geen."]

### Contact

Werkt iets niet, of heb je een vraag of klacht over toegankelijkheid? Neem contact op met [afdeling], via [e-mailadres] of [telefoonnummer]. We reageren binnen [vijf werkdagen].

Ben je niet tevreden over hoe we je klacht afhandelen? Dan kun je terecht bij [de Nationale ombudsman of de ombudsman van je gemeente of provincie].

---

## De status kiezen

Het register kent vijf statussen. Voor GovChat-NL betekent dat:

| Status | Wanneer |
|---|---|
| A: voldoet volledig | Een onafhankelijk onderzoek volgens WCAG-EM vond geen afwijkingen, of alleen afwijkingen die zijn opgelost. |
| B: voldoet gedeeltelijk | Er is een onafhankelijk onderzoek, en de gevonden afwijkingen staan in de verklaring met een plan om ze op te lossen. |
| C: eerste maatregelen genomen | Er is (nog) geen onafhankelijk onderzoek, maar er zijn wel maatregelen. Dit past bij een installatie die op de automatische toets en een eigen controle steunt. |
| D en E | Niet van toepassing als je een recente versie draait. |

Een nieuwe installatie zonder eigen onderzoek kiest dus status C. Na een onafhankelijk onderzoek kan dat B of A worden. Gebruikt je organisatie een eigen huisstijl ([branding](BRANDING.md)), toets dan zelf het kleurcontrast van je eigen kleuren: de automatische toets gebruikt de standaardkleuren.

Bijhouden: werk de verklaring bij na elk onderzoek, en minstens eens per jaar.
