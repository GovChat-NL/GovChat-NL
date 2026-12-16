# Wijzigingslogboek van het beheerpaneel

GovChat Admin houdt bij wie er wanneer heeft aangemeld en welke instellingen zijn gewijzigd. Je vindt het logboek in **GovChat Admin → Logboek**.

## Wat er in staat

Elke regel heeft:

- het tijdstip;
- de gebeurtenis: aanmelding, mislukte aanmelding, afmelding, wijziging, AVG-inzage of AVG-verwijdering;
- de route, bijvoorbeeld `POST /api/config/apps` (zonder de parameters na `?`);
- de uitkomst: de statuscode, zodat je ook geweigerde of mislukte wijzigingen ziet;
- een korte sessiecode van acht tekens: alle wijzigingen met dezelfde code horen bij één aanmelding;
- het adres waarvandaan het verzoek kwam, zoals het beheerpaneel het ziet.

Bij *AVG-inzage* (een gedownloade export) en *AVG-verwijdering* staat in plaats van de route een korte code voor de medewerker, en bij verwijdering of de controle achteraf *volledig* was. Naam en e-mailadres komen er niet in; zie [AVG-verzoeken](avg-verzoeken.md).

Alleen wijzigingen (alles behalve lezen) met een beheerderssessie komen erin. Aanroepen van interne diensten met een token en verzoeken van chatgebruikers niet.

## Wat er niet in staat

De inhoud van een wijziging wordt niet bewaard: geen prompts, teksten, instellingen, wachtwoorden of cookies. De sessiecode is een afgeleide van de sessiecookie, waarmee je niet kunt aanmelden.

## Beperking: één gedeeld wachtwoord

Alle beheerders melden aan met hetzelfde wachtwoord (`GOVCHAT_ADMIN_PASSWORD`). Het logboek laat daarom zien welke wijzigingen bij één aanmelding horen, maar niet welke persoon het was. Wil je dat per persoon weten, zet het beheerpaneel dan achter aanmelding via de identiteitsprovider van je organisatie (bijvoorbeeld een reverse proxy met SSO voor de beheeringang) en bewaar de logboeken van die proxy naast dit logboek.

## Opslag en bewaartermijn

Het logboek staat in `admin-audit.jsonl` in de datamap van het beheerpaneel, alleen leesbaar voor de dienst zelf. Groeit het bestand boven 2 MB, dan blijft de nieuwste helft bewaard. Dat zijn ruwweg tienduizend regels. Wil je langer bewaren, neem het bestand dan mee in je back-up of verzamel het met je logvoorziening.

Het adres in het logboek is een persoonsgegeven van de beheerder. Neem het logboek op in je verwerkingsregister en verwijder oude back-ups volgens je eigen bewaartermijn.
