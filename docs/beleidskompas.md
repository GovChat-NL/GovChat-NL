# Beleidskompas

Het Beleidskompas helpt een beleidsmedewerker bij een beleidsafweging in vier stappen. De medewerker beschrijft een casus in een gesprek en krijgt per stap een uitwerking met bronvermelding. Het is een ondersteunend hulpmiddel: het neemt geen besluiten en de medewerker blijft zelf verantwoordelijk voor de inhoud.

Dit document is voor beheerders. Het beschrijft wat gebruikers zien, wat er wordt bewaard, hoe je de app instelt en wat er op dit moment wel en niet werkt.

## Wat de gebruiker ziet

De app opent op een eigen pagina (`/beleidskompas/`) vanuit het app-menu of het startscherm. De pagina heeft drie delen:

- **Stappen** (links): de vier stappen met per stap een paar hulpvragen, en daaronder **Eerdere casussen**.
- **Gesprek** (midden): hier beschrijft de gebruiker de casus en stelt hij vragen.
- **Uitwerking** (rechts): de uitwerking van de gekozen stap, met de gebruikte bronnen.

Met **Stappenoverzicht** rechtsboven wisselt de gebruiker tussen een overzicht van de vier stappen en de uitwerking. Onder een antwoord kan de gebruiker met een duim aangeven of het bruikbaar was.

De vier stappen in de standaardinrichting:

| Stap | Onderwerp |
|---|---|
| 1 | Publiek en provinciaal belang |
| 2 | Rolbepaling provincie |
| 3 | Instrumentkeuze |
| 4 | Governance-inrichting |

De standaardteksten en de standaardbronnen gaan uit van een provincie. Een andere organisatie past de titels, hulpvragen, bronnen en prompts aan in het beheerpaneel (zie [Instellen](#instellen-in-het-beheerpaneel)).

## Wat werkt nu

- **Stap 1 is inhoudelijk uitgewerkt.** De workflow zoekt passende passages in de brondocumenten, laat het taalmodel de afweging maken en geeft een uitwerking met bronnen terug.
- **Stap 2, 3 en 4 hebben een eigen workflow en eigen teksten in de app, maar zijn inhoudelijk nog in ontwikkeling.** Vertel gebruikers dat, zodat ze de uitkomst van die stappen niet als volwaardig advies lezen.
- **Zonder taalmodel geeft stap 1 een voorbeelduitvoer.** Als LiteLLM niet is ingesteld of de aanroep mislukt, komt er een vaste uitvoer terug die uitdrukkelijk als voorbeeld is gemarkeerd (`"mode": "demo_fallback"`). De app doet dan niet alsof het een oordeel van het model is.
- **De meegeleverde brondocumenten zijn voorbeeldmateriaal.** Vervang ze door de kaders van je eigen organisatie voordat je de app breed aanbiedt.

## Wat er wordt bewaard

- **Casussen zijn gewone gesprekken.** Een casus wordt opgeslagen als een gesprek van de gebruiker in LibreChat, in dezelfde database als de andere chats. De bewaartermijn en het verwijderen volgen dus de regels voor chats (zie [retention-policy.md](retention-policy.md)). Alleen de gebruiker zelf ziet zijn casussen terug onder **Eerdere casussen**.
- **De browser onthoudt alleen welke casus open staat**, zodat de pagina na herladen dezelfde casus toont. Dat verdwijnt als het tabblad sluit.
- **Feedback is anoniem.** Van een duim omhoog of omlaag worden alleen de beoordeling, een eventuele toelichting, de stap en het tijdstip bewaard. Er wordt geen gebruiker, e-mailadres of gesprek bij opgeslagen. De laatste 500 reacties blijven bewaard en zijn in het beheerpaneel te zien.
- **Brondocumenten** die je in het beheerpaneel toevoegt, zijn gedeeld bronmateriaal voor alle gebruikers. Zet daar geen persoonsgegevens of vertrouwelijke stukken in: de tekst komt ook in de gegenereerde workflows terecht.

## Instellen in het beheerpaneel

Ga naar GovChat Admin en kies **Beleidskompas**. Je vindt daar:

- **Flow Builder.** De titel, de tekst over het specialistenteam, de disclaimer en de lijst met bronnen. Per stap: titel, beschrijving, prompt, de workflow en het webhookpad, en de instellingen voor het zoeken in de brondocumenten (aantal resultaten, minimale score en tags).
- **Documentenbibliotheek.** De brondocumenten waarin de stappen zoeken. Je voegt documenten toe met tags, waarop de stappen filteren.
- **Versies, publicatie en rollback.** Wijzigingen sla je eerst op als concept. Pas na **Publiceren** zien gebruikers ze. Elke publicatie krijgt een versie met een notitie, en je kunt terug naar een eerdere versie.
- **Workflow status.** Laat zien of de workflows van de stappen in n8n aanwezig zijn en synchroniseert ze opnieuw.
- **Gebruikersfeedback.** Het aantal duimen omhoog en omlaag en de toelichtingen.
- **Instellingen.** Standaardmodel, bewaartermijn in dagen, en de keuzes "bronvermelding afdwingen" en "menselijke validatie vereist".

Let op: de bewaartermijn en de twee keuzes onder **Instellingen** worden op dit moment alleen opgeslagen. Er is nog geen onderdeel dat ze afdwingt. Reken er dus niet op dat casussen na het ingestelde aantal dagen vanzelf verdwijnen; daarvoor gelden de regels voor chats.

## Techniek in het kort

- De pagina staat in `overlay/src/apps/beleidskompas/` en praat met het LibreChat-endpoint `govchat-beleidskompas` uit `librechat.yaml`.
- Dat endpoint stuurt het gesprek via de n8n-brug naar de workflow `beleidskompas-hoofdagent`, die de workflow van de gekozen stap aanroept. De workflows staan in `agents/n8n/workflows/beleidskompas/`.
- De workflow van stap 1 wordt gegenereerd uit `agents/beleidskompas/`. Pas het gegenereerde bestand niet met de hand aan; zie [de toelichting bij die map](../agents/beleidskompas/README.md).
- Modelaanroepen lopen via LiteLLM, net als bij de rest van GovChat-NL.

## Omgevingsvariabelen

| Variabele | Standaard | Betekenis |
|---|---|---|
| `BELEIDSKOMPAS_N8N_BASE_URL` | `http://n8n:5678` | Adres waarop de adminservice n8n bereikt voor de workflows van het Beleidskompas |
| `BELEIDSKOMPAS_N8N_WEBHOOK_TOKEN` | de waarde van `N8N_WEBHOOK_TOKEN` | Token waarmee de workflows van het Beleidskompas worden aangeroepen |

De overige inrichting (teksten, stappen, bronnen, workflows) stel je in het beheerpaneel in.

## Aan- en uitzetten

- Het Beleidskompas staat als app in het app-menu en op het startscherm. Een beheerder haalt de app daar weg of zet hem terug onder GovChat Admin, **Apps**.
- In de minimale modus (`GOVCHAT_MINIMAL_UI=true`) is het Beleidskompas niet beschikbaar; zie [deployment-configuration.md](deployment-configuration.md).

## Als het niet werkt

| Wat je ziet | Wat je controleert |
|---|---|
| De pagina opent, maar een antwoord blijft uit | Draait n8n en staan de workflows van het Beleidskompas aan? Kijk onder **Workflow status** in het beheerpaneel. |
| Het antwoord is duidelijk een voorbeeld | LiteLLM is niet ingesteld of niet bereikbaar. Controleer `LITELLM_URL` en `LITELLM_API_KEY`. |
| Wijzigingen uit het beheerpaneel zijn niet zichtbaar | Het concept is nog niet gepubliceerd. Kies **Publiceren**. |
| De app staat niet in het menu | Controleer de lijst onder **Apps** en of de minimale modus uit staat. |
