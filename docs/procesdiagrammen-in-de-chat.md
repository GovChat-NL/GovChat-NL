# Procesdiagrammen en beslisbomen in de chat

De assistent kan een beschreven proces of procedure in beeld brengen als procesdiagram (stroomschema) of
als beslisboom. Het diagram verschijnt in het antwoord. Onder het diagram kan de gebruiker de stappen als
lijst bekijken, het diagram als tekst kopiëren en het downloaden als afbeelding (PNG of SVG).

Grafieken van cijfers vallen hier niet onder; zie daarvoor [grafieken in de chat](grafieken-in-de-chat.md). Illustraties en foto's lopen via
de afbeeldingstool.

## Hoe het werkt

1. De orkestrator heeft een tool `govchat_diagram_tool`. Het model stuurt daar een beschrijving van het
   diagram naartoe: een titel, de stappen en de pijlen daartussen.
2. De overlay-admin controleert die beschrijving streng en geeft een klein tekstblok terug.
   Het model neemt dat blok over in zijn antwoord.
3. De GovChat-overlay in de browser herkent het blok, controleert het opnieuw, rekent de indeling uit en
   tekent het diagram.

Het blok is een gewoon codeblok met de taal `procesdiagram` en één regel JSON:

````text
```procesdiagram
{"titel":"Aanvraag behandelen","stappen":[{"id":"a","tekst":"Aanvraag ontvangen","soort":"start"},{"id":"b","tekst":"Is de aanvraag compleet?","soort":"beslissing"},{"id":"c","tekst":"Aanvulling opvragen"},{"id":"d","tekst":"Afgerond","soort":"einde"}],"pijlen":[{"van":"a","naar":"b"},{"van":"b","naar":"c","tekst":"Nee"},{"van":"c","naar":"b"},{"van":"b","naar":"d","tekst":"Ja"}]}
```
````

Het gesprek bevat dus alleen deze tekst. Er wordt geen afbeelding opgeslagen en er komt geen bestand bij.
Wie het gesprek exporteert of deelt, krijgt dezelfde tekst mee; de gedeelde pagina tekent het diagram opnieuw.

Het model bepaalt alleen wát er in het diagram staat. Wáár elke stap komt en hoe de pijlen lopen, rekent
de browser uit ([diagram-layout.js](../overlay/src/shared/diagram-layout.js)): elke stap komt onder zijn
voorgangers, pijlen kruisen zo min mogelijk, en een pijl terug naar een eerdere stap (een lus) loopt om de
tussenliggende stappen heen.

## Waarom dit veilig is

- **Alleen gegevens, geen code.** Het model kan niets anders aanleveren dan stappen, pijlen en platte tekst.
  Er wordt geen HTML, JavaScript, SVG of diagramtaal van het model uitgevoerd of ingevoegd. Onbekende velden
  worden geweigerd; kleuren, opmaak, afbeeldingen en links kan het model niet meegeven.
- **Geen externe dienst.** Het diagram wordt in de browser getekend door code uit deze repository
  ([diagram-render.js](../overlay/src/shared/diagram-render.js)). Er is geen externe bibliotheek, geen CDN
  en er gaat geen inhoud naar een andere partij.
- **Twee keer gecontroleerd.** De server en de browser gebruiken exact dezelfde controle
  ([diagram-spec.js](../overlay/src/shared/diagram-spec.js)); een test bewaakt dat beide kopieën gelijk blijven.
  De browser vertrouwt het model dus niet: ook een blok dat het model zelf verzint, moet door de controle.
- **Tekst blijft tekst.** Teksten worden als platte tekst geplaatst. Stuurtekens en onzichtbare
  richtingstekens worden geweigerd. Een stap met de tekst `<script>` verschijnt letterlijk als tekst.
- **Begrensd.** Maximaal 16 KiB per diagram, 40 stappen, 80 pijlen, 6 rollen en 90 tekens per stap.
- **Ongeldig is zichtbaar.** Kan een blok niet getekend worden, dan blijft de oorspronkelijke tekst staan met
  een korte melding eronder. Er verdwijnt nooit inhoud.

Het diagram is zo betrouwbaar als de stappen die het model aanlevert. De toolbeschrijving draagt het model op
alleen stappen, rollen en beslissingen te gebruiken die de gebruiker heeft beschreven of die uit een document
of toolresultaat komen, door te vragen bij een vage beschrijving en aannames te benoemen. Dat is een
instructie, geen garantie: gebruikers moeten het diagram blijven controleren. De stappenlijst onder het
diagram maakt dat eenvoudig.

## Aan- en uitzetten

De volgorde is: **keuze in GovChat Admin → omgevingsvariabele → standaard (aan)**.

| Waar | Instelling |
|---|---|
| GovChat Admin → Assistent en modellen → Hulpmiddelen in de chat | Vinkje **Procesdiagrammen en beslisbomen in de chat** |
| `.env` | `N8N_ORCHESTRATOR_ENABLE_DIAGRAM` (`true` of `false`, standaard `true`) |

Een opgeslagen keuze in het beheerpaneel wint van de omgevingsvariabele. De omgevingsvariabele geldt voor de
service **govchat-overlay-admin** en moet letterlijk `true` of `false` zijn.

Staat de functie uit, dan:

- krijgt het model de tool niet aangeboden, ook niet in een lopend gesprek;
- weigert de server een aanroep met `TOOL_DISABLED`;
- tekent de chat geen procesdiagramblokken meer. Bestaande blokken in oudere gesprekken zijn dan als tekst te zien.

Draait het admin-overlayprofiel niet, dan is er geen gepubliceerde configuratie en staat de functie uit.
Na een wijziging in het beheerpaneel hoeft niets herstart te worden; gebruikers herladen de chatpagina.

LibreChat v0.8.8 tekent zelf ook Mermaid-codeblokken. Dat staat los van deze functie en van deze
schakelaar: een model dat uit zichzelf een Mermaid-blok schrijft, krijgt dat door LibreChat getekend, zonder
de controle, de begrenzing en de stappenlijst die hier beschreven zijn. De toolbeschrijving draagt het model
daarom op voor procesdiagrammen deze tool te gebruiken en geen Mermaid-blok te schrijven.

## Wat gebruikers kunnen vragen

| Onderdeel | Mogelijkheden |
|---|---|
| Soort stap (`soort`) | `start`, `stap` (standaard), `beslissing` (ruit), `document` (een stuk dat wordt gemaakt), `einde` |
| Pijl | Van een stap naar een andere stap, met een optionele korte tekst. Een pijl terug (lus) mag |
| Beslissing | Minstens twee uitgaande pijlen, elk met een tekst zoals Ja of Nee |
| Rol (`rol`) | Wie de stap uitvoert. Elke rol krijgt een eigen kleur en komt in de legenda; maximaal 6 rollen |
| Richting (`richting`) | `omlaag` (standaard) of `rechts` voor een kort, recht proces |

Optionele velden voor het hele diagram: `ondertitel` en `bron`. Het diagram volgt het lichte of donkere thema
van de chat; de download is altijd licht, met titel, legenda en bron erin, zodat hij in een document past.
Een breed diagram krimpt mee tot het nog leesbaar is en schuift daarna horizontaal.

Toegankelijkheid: elk diagram heeft een tekstbeschrijving voor schermlezers en een stappenlijst met per stap
wat erop volgt. Rollen zijn te onderscheiden via de legenda en de stappenlijst, niet alleen via kleur. De
soort stap is te zien aan de vorm, niet alleen aan de kleur.

## Uitrol

Deze functie raakt drie onderdelen. Voer de stappen uit tijdens een gepland moment.

1. **overlay-admin**: bouw de image opnieuw (`make rebuild-admin`). Bij het starten publiceert de service de
   configuratie inclusief de nieuwe schakelaar.
2. **n8n**: importeer en publiceer de nieuwe subworkflow
   [govchat-utility-diagram.json](../agents/n8n/workflows/govchat-utility-diagram.json) en de bijgewerkte
   [orkestrator](../agents/n8n/workflows/algemeen/orchestrator-litellm.json). Importeer bij een bestaande
   installatie gericht deze twee bestanden; `make reload-workflows` herimporteert alle workflows en overschrijft
   lokale aanpassingen. Herstart daarna n8n en de runners, zodat de bijgewerkte
   [toolpolicy](../scripts/n8n-orchestrator-tool-policy.js) geladen wordt.
3. **Overlay**: de bestanden in `overlay/src/` worden direct door nginx geserveerd; er is geen build nodig.
   Gebruikers herladen de chatpagina.

Workflow-id's en webhookpaden van bestaande workflows zijn niet gewijzigd. De nieuwe subworkflow heeft id
`govchat-utility-diagram`, alleen een Execute Workflow Trigger en geen webhook. Een oudere gepubliceerde
configuratie zonder de nieuwe schakelaar blijft geldig voor de andere tools; de diagramtool staat dan uit
totdat de overlay-admin opnieuw gepubliceerd heeft.

Terugdraaien: zet het vinkje uit. Dat is direct effectief en vereist geen herimport.

## Intern contract

`POST /api/orchestrator/tools/diagram` op de overlay-admin, met dezelfde interne authenticatie en foutvorm als
de andere [utility-tools](orchestrator-utility-tools.md). De body is de diagrambeschrijving. Een geslaagd antwoord:

```json
{"ok":true,"tool":"diagram","stappen":4,"pijlen":4,"markdown":"```procesdiagram\n{...}\n```","instructie":"Neem het veld markdown exact en volledig over ..."}
```

Een afgekeurde beschrijving geeft HTTP 400 met `INVALID_INPUT` en een Nederlandse uitleg, zodat het model de
invoer kan corrigeren. De tool doet geen bronaanvragen en slaat niets op.

## Tests

- [Server, configuratie, policy en workflow](../tests/orchestrator/utility-diagram.test.js)
- [Indeling, weergave en veiligheid van de browsercode](../tests/overlay/diagrams.test.js)
- Toolkeuze: de cases `procesdiagram-*` in [cases.json](../tests/orchestrator/llm-eval/cases.json)

## Bekende beperkingen

- De weergave hangt aan de manier waarop LibreChat codeblokken opbouwt (gecontroleerd met v0.8.8). Controleer
  de diagrammen na een LibreChat-upgrade. Werkt de koppeling niet meer, dan blijven de blokken als tekst zichtbaar.
- Geen zwembanen, organogrammen, tijdlijnen of BPMN-symbolen. Rollen worden met kleur en legenda getoond.
- De indeling is automatisch. Bij veel kruisende verbanden kan een diagram druk worden; splits het proces dan
  in deelprocessen.
- Het model moet het blok letterlijk overnemen. Past het model het blok aan, dan controleert de browser het
  opnieuw en toont bij een fout de tekst met een melding.
