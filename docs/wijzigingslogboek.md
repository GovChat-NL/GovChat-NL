# Wijzigingslogboek van het beheerpaneel

GovChat Admin houdt bij wie er wanneer heeft aangemeld en welke instellingen zijn gewijzigd. Je vindt het logboek in **GovChat Admin → Logboek**.

## Wat er in staat

Elke regel heeft:

- het tijdstip;
- de beheerder: de naam uit de identiteitsprovider, of *Gedeeld wachtwoord*;
- de gebeurtenis: aanmelding, mislukte aanmelding, afmelding, wijziging, AVG-inzage, AVG-verwijdering, sessie beëindigd (een beheerder meldde een sessie af op de pagina [Beveiliging](beveiliging.md)) of toegang geweigerd (aanmelden van buiten de toegestane netwerken);
- de route, bijvoorbeeld `POST /api/config/apps` (zonder de parameters na `?`);
- de uitkomst: de statuscode, zodat je ook geweigerde of mislukte wijzigingen ziet;
- een korte sessiecode van acht tekens: alle wijzigingen met dezelfde code horen bij één aanmelding;
- het adres waarvandaan het verzoek kwam, zoals het beheerpaneel het ziet.

Bij *AVG-inzage* (een gedownloade export) en *AVG-verwijdering* staat in plaats van de route een korte code voor de medewerker, en bij verwijdering of de controle achteraf *volledig* was. Naam en e-mailadres komen er niet in; zie [AVG-verzoeken](avg-verzoeken.md).

Alleen wijzigingen (alles behalve lezen) met een beheerderssessie komen erin. Aanroepen van interne diensten met een token en verzoeken van chatgebruikers niet.

## Wat er niet in staat

De inhoud van een wijziging wordt niet bewaard: geen prompts, teksten, instellingen, wachtwoorden of cookies. De sessiecode is een afgeleide van de sessiecookie, waarmee je niet kunt aanmelden.

## Wie het was

Melden beheerders aan met hun eigen account (zie [beheerders en rollen](beheerders-en-rollen.md)), dan staat bij elke regel hun naam. Ook een wijziging die hun rol niet toestaat komt erin, met uitkomst 403. Een aanmelding van iemand zonder rol staat erin als mislukte aanmelding, met naam.

Wie met het gedeelde wachtwoord (`GOVCHAT_ADMIN_PASSWORD`) aanmeldt, staat erin als *Gedeeld wachtwoord*. Dan laat alleen de sessiecode zien welke wijzigingen bij één aanmelding horen, niet welke persoon het was. Zet het gedeelde wachtwoord daarom uit zodra eigen accounts werken.

## Opslag en bewaartermijn

Het logboek staat in `admin-audit.jsonl` in de datamap van het beheerpaneel, alleen leesbaar voor de dienst zelf. Groeit het bestand boven 2 MB, dan blijft de nieuwste helft bewaard. Dat zijn ruwweg tienduizend regels. Wil je langer bewaren, neem het bestand dan mee in je back-up of verzamel het met je logvoorziening.

Het adres en de naam in het logboek zijn persoonsgegevens van de beheerder. Neem het logboek op in je verwerkingsregister en verwijder oude back-ups volgens je eigen bewaartermijn.
