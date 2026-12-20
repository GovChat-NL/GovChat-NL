# Compliancepakket voor FG, CISO en AI-officer

Voordat een overheidsorganisatie GovChat-NL in gebruik neemt, beoordelen de functionaris gegevensbescherming (FG), de CISO en de AI-officer het. Dit pakket maakt die eerste stap kleiner. Het bevat sjablonen waarin alles wat GovChat-NL zelf bepaalt al is ingevuld. Wat per organisatie verschilt, staat als *[invullen: …]* met een korte uitleg.

De sjablonen zijn een startpunt, geen juridisch advies. De organisatie blijft verantwoordelijk voor de uiteindelijke DPIA, registratie en maatregelen.

Nagelopen voor versie: 26.12.0

## Wat erin zit

| Document | Voor wie | Waarvoor |
| --- | --- | --- |
| [DPIA-sjabloon](dpia.md) | FG, privacyadviseur | Een gegevensbeschermingseffectbeoordeling volgens de indeling van het Model DPIA Rijksdienst, met de gegevens, opslagplaatsen, bewaartermijnen en externe diensten van GovChat-NL al ingevuld |
| [Verwerkingsregister](verwerkingsregister.md) | FG, privacyadviseur | Een voorbeeldregel voor het register van verwerkingsactiviteiten (artikel 30 AVG) |
| [Algoritmeregister en AI-verordening](algoritmeregister.md) | AI-officer, FG | Een voorbeeldtekst voor het Algoritmeregister en een indeling naar risico onder de AI-verordening, per functionaliteit |
| [BIO2-maatregelen](bio.md) | CISO | Welke maatregelen uit de BIO2 GovChat-NL zelf afdekt, welke gedeeld zijn en welke bij de organisatie blijven |
| [GovChat-NL en de Archiefwet](archiefwet.md) | Archivaris, informatiebeheerder | Wat GovChat-NL bewaart en hoe lang, of het archiefbescheiden kunnen zijn, wat de medewerker naar het DMS brengt en hoe vernietiging wordt verantwoord |

## Zo gebruik je het pakket

1. Kopieer de documenten naar je eigen documentomgeving.
2. Vul de plekken met *[invullen: …]* in. De uitleg erbij zegt welke keuze je maakt en waar je de waarde in GovChat-NL vindt.
3. Controleer de ingevulde GovChat-feiten tegen je eigen installatie. Een organisatie kan bewaartermijnen, modellen en apps anders instellen dan de standaard. De standaardwaarden staan in [`.env.example`](../../.env.example); wat je in GovChat Admin hebt ingesteld, gaat voor.
4. Laat de FG, de CISO en de AI-officer elk hun deel beoordelen en leg het besluit vast.

## Bij elke release nagelopen

Dit pakket loopt mee met de software. Bij elke release wordt het nagelopen en wordt de regel *Nagelopen voor versie* hierboven bijgewerkt; `scripts/release.py check --release` weigert een release zonder die regel (zie [Versies en releases](../releases.md)). Daarnaast controleert een test bij elke wijziging dat de DPIA elke container, elke bewaartermijn en elke plek met gebruikersgegevens noemt, en dat het Algoritmeregister elke app indeelt. Komt er een container, bewaartermijn of app bij, dan faalt die test tot het pakket is bijgewerkt.

Lees bij een nieuwe versie het [wijzigingsoverzicht](../../CHANGELOG.md) en kijk of je eigen DPIA en registratie moeten worden aangepast.

## Verder lezen

- [Bewaarbeleid](../retention-policy.md): hoe lang gegevens bewaard blijven en wat de opruimtaak niet dekt.
- [AVG-verzoeken](../avg-verzoeken.md): inzage en verwijdering per medewerker, en waar gegevens staan.
- [Archief en bewaartermijnen](../archief.md): het pakket voor het DMS en de verantwoording van vernietiging.
- [Wijzigingslogboek](../wijzigingslogboek.md): wat het beheerpaneel vastlegt.
- [Toegang tot apps](../toegang-tot-apps.md): apps per groep openzetten.
- [Beveiliging van de reverse proxy](../nginx-security.md) en [Kwaliteit en beveiliging](../kwaliteit-en-beveiliging.md).
