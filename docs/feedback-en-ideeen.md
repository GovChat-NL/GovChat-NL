# Feedback en ideeën

Met een duim omhoog of omlaag zegt een gebruiker iets over één antwoord. Wat hij mist, wat niet werkt of welke app zijn werk makkelijker zou maken, past daar niet in. Met **Feedback en ideeën** stuurt een gebruiker dat in een kort formulier naar de beheerders. In GovChat Admin lees je de berichten, geef je aan wat ermee gebeurt en download je ze als CSV.

De functie staat standaard **uit**.

## Wat de gebruiker ziet

- In de kopregel van de chat staat een knop **Feedback en ideeën** (een tekstballon).
- In het appmenu, ook op de pagina's van de apps, staat onder de apps de regel **Mis je een app? Deel je idee**.

Beide openen hetzelfde formulier:

- **Waar gaat je bericht over?** Een idee voor een app of functie, er werkt iets niet goed, een compliment of iets anders.
- **Over welk onderdeel?** Algemeen, de chat of een van de apps uit het appmenu. Het formulier kiest alvast het onderdeel waar de gebruiker op dat moment is.
- **Je bericht**, van 10 tot en met 2000 tekens.
- Een vakje **Beheerders mogen contact met mij opnemen over dit bericht**. Dit vakje staat uit en is er alleen als je dat toestaat.

Na het versturen ziet de gebruiker een bedankje. Het gesprek waar de gebruiker in zat, wordt niet meegestuurd.

![Het formulier Feedback en ideeën in de chat](img/feedback-en-ideeen/formulier.png)

![De regel Mis je een app? Deel je idee in het appmenu](img/feedback-en-ideeen/appmenu.png)

## Wat de beheerder ziet

Onder **Inzicht → Feedback en ideeën** staan de berichten, de nieuwste bovenaan. Per bericht zie je de soort, het onderdeel, het moment en de tekst. Je kunt:

- filteren op soort en op status;
- de status zetten op *Nieuw*, *Opgepakt* of *Afgehandeld* en er een notitie voor je collega-beheerders bij zetten (hooguit 500 tekens);
- een bericht verwijderen;
- de lijst, met het gekozen filter, downloaden als CSV voor bijvoorbeeld een overleg over de roadmap.

De gebruiker ziet de status en de notitie niet. Wil je iemand laten weten wat er met zijn idee gebeurt, dan kan dat alleen als hij contact toestond: zijn naam en e-mailadres staan dan bij het bericht.

Alleen een beheerder met de rol *Volledig beheer* kan berichten wijzigen of verwijderen en de instellingen aanpassen. Met *Alleen lezen* kun je de berichten lezen. Wijzigingen staan in het [wijzigingslogboek](wijzigingslogboek.md).

![De beheerpagina met ingestuurde berichten](img/feedback-en-ideeen/beheerpagina.png)

## Wat er wordt bewaard

Voor het verwerkingsregister:

- Per bericht: de soort, het onderdeel, de tekst, het moment, de status en de notitie van de beheerder.
- Een afdruk (hash) van het gebruikers-id. Daarmee telt GovChat Admin het maximum per dag en vindt het de berichten terug bij een [AVG-verzoek](avg-verzoeken.md). Het gebruikers-id zelf staat er niet bij en de afdruk is voor beheerders niet zichtbaar.
- De naam en het e-mailadres van de gebruiker, **alleen** als hij het vakje voor contact aanvinkte. Die komen uit de sessie van LibreChat; de gebruiker typt ze niet zelf.
- De tekst is vrije invoer. Het formulier vraagt geen persoonsgegevens of vertrouwelijke informatie in te vullen, maar kan dat niet verhinderen. Kies daarom een bewaartermijn die past bij je organisatie.

De berichten staan in de datamap van GovChat Admin (`private/feedback-form-entries.json`) en gaan niet naar een taalmodel of een andere dienst. Een bericht wordt na de bewaartermijn vanzelf verwijderd; GovChat Admin ruimt elk uur op. De berichten tellen mee bij inzage en verwijdering op de pagina **AVG-verzoeken**.

## Instellingen

De instellingen staan onderaan de pagina. Wat je daar opslaat, gaat voor de waarde in `.env` en werkt binnen een minuut, zonder herstart.

| Omgevingsvariabele | Standaard | Wat het doet |
| --- | --- | --- |
| `GOVCHAT_FEEDBACK_FORM_ENABLED` | `false` | Feedback en ideeën aan of uit. Uit: geen knop, geen regel in het appmenu, en de server weigert nieuwe berichten. Berichten die er al zijn, blijven leesbaar tot de bewaartermijn om is. |
| `GOVCHAT_FEEDBACK_FORM_CONTACT` | `true` | Of het formulier het vakje voor contact toont. Uit: alle berichten zijn zonder naam. |
| `GOVCHAT_FEEDBACK_FORM_RETENTION_DAYS` | `365` | Bewaartermijn in dagen (30 tot en met 1825). |
| `GOVCHAT_FEEDBACK_FORM_MAX_PER_DAY` | `5` | Hooguit zoveel berichten per gebruiker per dag (1 tot en met 50). |
| `GOVCHAT_FEEDBACK_FORM_INTRO` | leeg | Eigen tekst boven het formulier, hooguit 300 tekens. Bijvoorbeeld waar gebruikers een storing melden. |

GovChat Admin publiceert voor de browser alleen of het formulier aan staat, of het vakje voor contact erbij hoort, de eigen tekst en de maximale lengte, in `/govchat-overlay/feedback-form.json`. Dat bestand is zonder inloggen op te vragen. Zet in de eigen tekst dus geen vertrouwelijke informatie.

## Grenzen

- Een gebruiker krijgt geen antwoord in GovChat en kan zijn eigen berichten niet teruglezen. Gebruikers zien elkaars ideeën niet en kunnen er niet op stemmen.
- Het formulier is geen meldpunt voor storingen of beveiligingsincidenten. Verwijs daarvoor in de eigen tekst naar je servicedesk.
- Er gaat geen melding naar beheerders als er een bericht binnenkomt. Het aantal nieuwe berichten staat bovenaan de pagina.
- De duimpjes onder een antwoord blijven werken zoals ze deden; zie [waardering van antwoorden](inzicht-waardering.md) en [feedback voorstellen](feedbacksuggesties.md).
