# Waardering van antwoorden

Gebruikers kunnen een antwoord in de chat waarderen met duim omhoog of duim omlaag. In GovChat Admin zie je onder **Inzicht → Waardering** hoe vaak dat gebeurt en welk deel positief is. Zo zie je of een nieuwe masterprompt, een ander model of een nieuw hulpmiddel de antwoorden beter of slechter maakt, zonder één gesprek te lezen.

## Wat je ziet

- **Kerncijfers** over de laatste vier weken: het aandeel positief, met het verschil in procentpunten met de weken daarvoor, het aantal waarderingen en hoe vaak er duim omlaag is gegeven.
- **Een tijdlijn per week** met het aandeel positief (lijn) en het aantal waarderingen (grijze balk). Een oranje streepje markeert een wijziging aan de assistent: de masterprompt, de modelkeuze, de naam, de hulpmiddelen of de instellingen van de assistent. Die markeringen komen uit het [wijzigingslogboek](wijzigingslogboek.md).
- **Per onderdeel**: per model, per app (de chat of het Beleidskompas) en per hulpmiddel dat in het antwoord is gebruikt. Je ziet de laatste vier weken naast de weken daarvoor.

Een week begint op maandag, in Nederlandse tijd. Een waardering telt in de week waarin hij gegeven of voor het laatst aangepast is. De cijfers worden hooguit vijf minuten bewaard; daarna telt de pagina opnieuw.

## Wat er wel en niet wordt gebruikt

Voor het verwerkingsregister:

- De pagina telt in de gesprekkendatabase van LibreChat (MongoDB). Per gewaardeerd antwoord gebruikt de telling alleen: de waardering (omhoog of omlaag), het tijdstip, het model, de app, de namen van gebruikte hulpmiddelen en het gebruikers-id.
- Het gebruikers-id dient alleen om te tellen hoeveel **verschillende** gebruikers in een groep zitten. Het blijft in de database: GovChat Admin krijgt alleen het aantal.
- De tekst van vragen, antwoorden en de toelichting bij een waardering wordt niet opgevraagd. Namen en e-mailadressen ook niet.
- GovChat Admin slaat geen uitkomsten op schijf op.
- **Minimale groepsgrootte.** Een week of onderdeel met minder verschillende gebruikers dan de ingestelde grens (standaard 5) toont geen aantallen, alleen *te klein*. Zo kun je niet herleiden wat één collega vond. Totalen over alle onderdelen samen worden wel getoond; houd daar rekening mee als er heel weinig gebruikers zijn.

## Koppelen aan de gesprekkendatabase

De pagina leest met een eigen MongoDB-account dat alleen de collecties `messages` en `conversations` mag lezen. Het account mag niets schrijven of verwijderen en kan de gebruikerslijst niet lezen. De migratie `20261217-inzicht-leesaccount` maakt het aan en zet het adres in `.env`:

```sh
make migraties FASE=na-start
docker compose up -d --force-recreate govchat-overlay-admin
```

Draai je GovChat-NL met de Helm-chart op Kubernetes, maak het account dan met dezelfde opdrachten in `mongosh` en zet het adres als `GOVCHAT_INSIGHTS_MONGO_URI` in het Secret van de chart.

Zonder dit adres toont de pagina een uitleg in plaats van cijfers. Gebruik in `GOVCHAT_INSIGHTS_MONGO_URI` nooit het beheeraccount van MongoDB (`MONGO_ROOT_USER`): dat mag alles.

## Instellingen

De instellingen staan onderaan de pagina. Wat je daar opslaat, gaat voor de waarde in `.env` en werkt zonder herstart. Het adres van de database staat alleen in `.env`.

| Omgevingsvariabele | Standaard | Wat het doet |
| --- | --- | --- |
| `GOVCHAT_INSIGHTS_MONGO_URI` | leeg | Adres van de gesprekkendatabase met het leesaccount. Alleen via `.env`. |
| `GOVCHAT_FEEDBACK_INSIGHTS_ENABLED` | `true` | Het overzicht aan of uit. |
| `GOVCHAT_INSIGHTS_MIN_GROUP` | `5` | Minimale groepsgrootte (2 tot en met 100). |
| `GOVCHAT_FEEDBACK_INSIGHTS_WEEKS` | `12` | Hoeveel weken het overzicht terugkijkt (4 tot en met 52). |

## Meer feedback krijgen

Met [feedback voorstellen](feedbacksuggesties.md) stelt de chat een duim omlaag met toelichting voor als uit het gesprek blijkt dat een antwoord niet goed ging. De gebruiker verzendt hem met één klik; de waardering telt hier gewoon mee. De instellingen daarvoor staan ook onderaan deze pagina.

Wil je meer horen dan een duim, bijvoorbeeld welke app gebruikers missen? Zet dan [Feedback en ideeën](feedback-en-ideeen.md) aan.

## Grenzen

- Een hulpmiddel telt alleen als LibreChat het in het antwoord heeft vastgelegd. Hulpmiddelen die n8n achter de orkestrator aanroept zonder dat LibreChat ze ziet, staan er niet bij.
- Het aantal waarderingen is meestal klein ten opzichte van het aantal antwoorden. Een verschil van een paar procentpunt in een week met weinig waarderingen zegt weinig.
