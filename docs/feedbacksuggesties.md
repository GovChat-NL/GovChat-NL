# Feedback voorstellen als een antwoord niet goed ging

Gebruikers geven weinig feedback. Een duim omlaag kost één klik, maar een toelichting schrijft bijna niemand, terwijl juist die uitleg laat zien wat er misging. Vaak blijkt al uit het gesprek dat een antwoord niet goed was: de gebruiker stelt dezelfde vraag opnieuw, schrijft *nee, dat bedoel ik niet* of reageert geïrriteerd. Met deze functie stelt de chat op zo'n moment een kant-en-klare feedback voor, die de gebruiker alleen nog hoeft te bekijken en te verzenden.

De functie staat standaard **uit**.

## Wat de gebruiker ziet

Onder het antwoord dat niet goed ging verschijnt een rustige kaart: *Ging dit antwoord niet goed? Stuur deze feedback.* De kaart heeft:

- een voorgestelde duim omlaag met een reden (bijvoorbeeld *Sloot niet aan op mijn vraag*), die de gebruiker kan wijzigen;
- een korte, vooraf ingevulde toelichting, bijvoorbeeld *Het antwoord sloot niet aan op mijn vraag: de assistent begreep niet wat ik bedoelde.* De gebruiker kan die aanpassen of aanvullen;
- de knoppen **Feedback verzenden** en **Nee, bedankt**, en een kruisje om te sluiten.

Er wordt **nooit iets verzonden zonder klik** op *Feedback verzenden*. Klikt de gebruiker de kaart weg of negeert hij hem, dan wordt er niets opgeslagen.

![Kaart met voorgestelde feedback onder een antwoord](img/feedbacksuggesties/kaart.png)

## Wanneer de kaart verschijnt

De chat kijkt na elk bericht naar het gesprek dat in beeld staat. Een kaart verschijnt onder een antwoord als:

| Signaal | Voorbeelden van wat de gebruiker daarna schrijft | Voorgestelde reden |
| --- | --- | --- |
| Correctie | *Nee, ik bedoelde…*, *dat bedoel ik niet*, *je begrijpt mijn vraag niet*, *dat klopt niet* | Sloot niet aan op mijn vraag |
| Dezelfde vraag opnieuw | dezelfde of bijna dezelfde vraag, of *nogmaals: …* | Sloot niet aan op mijn vraag |
| Frustratie | *waardeloos*, *nog steeds niet*, *???* | Hielp me niet verder |
| De assistent weet het niet | het antwoord zelf zegt *ik weet het niet* of *ik kan daar geen informatie over vinden* | Hielp me niet verder |

Een losse *nee* telt niet als correctie als de assistent net een vraag stelde (*Wil je meer weten?*). Een antwoord dat de gebruiker al heeft gewaardeerd, krijgt geen kaart.

De herkenning gebruikt eenvoudige regels in de browser, zonder taalmodel. Ze mist dus soms iets en ziet soms een signaal dat er niet is. Daarom stelt ze alleen voor, en beslist de gebruiker.

**Niet te vaak.** Standaard verschijnt er hooguit één kaart per gesprek. Klikt de gebruiker een kaart weg, dan komt er in dat gesprek geen nieuwe meer.

## Waar de feedback terechtkomt

Een verzonden suggestie is een gewone waardering van LibreChat: een duim omlaag met een reden en de toelichting, op hetzelfde antwoord. **Inzicht → Waardering** telt hem dus mee, net als een duim die de gebruiker zelf geeft (zie [waardering van antwoorden](inzicht-waardering.md)). De duimknop onder het antwoord toont de waardering na het opnieuw laden van het gesprek.

LibreChat bewaart bij een waardering geen kenmerk van waar hij vandaan komt. Of een waardering via een suggestie is gegeven, is daarom niet apart te zien. Het effect zie je aan het aantal waarderingen met duim omlaag op de pagina Waardering, voor en na het aanzetten.

## Privacy

- De herkenning draait in de browser van de gebruiker, op het gesprek dat al in beeld staat. Er gaat geen tekst naar een server of taalmodel.
- De voorgestelde toelichting is een vaste zin per soort signaal. Er staat geen tekst uit het gesprek in.
- De browser onthoudt per gesprek alleen hoeveel kaarten er waren en of de gebruiker er een wegklikte (in de lokale opslag van de browser, voor de laatste 100 gesprekken). Geen tekst.
- Pas na een klik op *Feedback verzenden* slaat LibreChat de waardering en de toelichting op bij het antwoord, op dezelfde plek als een gewone waardering. Ze valt onder dezelfde bewaartermijn als het gesprek.

Zet je deze functie aan, neem dan in je DPIA op dat gebruikers een voorgestelde toelichting kunnen verzenden; zie het [DPIA-sjabloon](compliance/dpia.md).

## Instellingen

De instellingen staan onderaan **Inzicht → Waardering** in GovChat Admin. Wat je daar opslaat, gaat voor de waarde in `.env` en werkt zonder herstart: de chat leest de instelling bij het laden van de pagina.

| Omgevingsvariabele | Standaard | Wat het doet |
| --- | --- | --- |
| `GOVCHAT_FEEDBACK_SUGGESTIONS_ENABLED` | `false` | Feedback voorstellen aan of uit. |
| `GOVCHAT_FEEDBACK_SUGGESTIONS_MAX` | `1` | Hooguit zoveel kaarten per gesprek (1 tot en met 5). |

GovChat Admin publiceert alleen deze twee waarden voor de browser, in `/govchat-overlay/feedback-suggestions.json`. Dat bestand is zonder inloggen op te vragen en bevat verder niets.

De functie heeft de gesprekkendatabase niet nodig: hij werkt ook als Inzicht nog niet is gekoppeld. Wel moet de waardering in LibreChat aan staan (dat is de standaard).

## Grenzen

- De regels zijn in het Nederlands, met een paar Engelse varianten.
- De kaart staat onder het antwoord waar het om gaat. Dat is meestal het antwoord vlak boven de laatste vraag; scroll je verder, dan kan de kaart buiten beeld staan.
- Werkt in de chat van LibreChat, niet in de apps met een eigen scherm (die hebben hun eigen feedback).
