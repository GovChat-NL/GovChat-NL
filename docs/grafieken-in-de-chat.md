# Grafieken en kerncijfers in de chat

De assistent kan cijfers in beeld brengen: als staaf-, balk-, lijn-, vlak-, cirkel- of ringdiagram, of als
een blok met kerncijfers. De grafiek verschijnt in het antwoord. Onder de grafiek kan de gebruiker de
cijfers als tabel bekijken en de grafiek downloaden als afbeelding (PNG) of als cijferbestand (CSV).
Een blok met kerncijfers heeft alleen de download als cijferbestand.

Procesdiagrammen, stroomschema's en beslisbomen vallen hier niet onder; zie daarvoor [procesdiagrammen in de chat](procesdiagrammen-in-de-chat.md).
Illustraties en foto's lopen via de afbeeldingstool.

## Hoe het werkt

1. De orkestrator heeft een tool `govchat_chart_tool`. Het model stuurt daar een beschrijving van de
   grafiek naartoe: het type, een titel, de labels en de getallen.
2. De overlay-admin controleert die beschrijving streng en geeft een klein tekstblok terug.
   Het model neemt dat blok over in zijn antwoord.
3. De GovChat-overlay in de browser herkent het blok, controleert het opnieuw en tekent de grafiek.

Het blok is een gewoon codeblok met de taal `grafiek` en één regel JSON:

````text
```grafiek
{"type":"staaf","titel":"Aanvragen per kwartaal","categorieen":["Q1","Q2","Q3","Q4"],"reeksen":[{"naam":"Aanvragen","waarden":[412,468,390,521]}],"bron":"Fictief voorbeeld"}
```
````

Het gesprek bevat dus alleen deze tekst. Er wordt geen afbeelding opgeslagen en er komt geen bestand bij.
Wie het gesprek exporteert of deelt, krijgt dezelfde tekst mee; de gedeelde pagina tekent de grafiek opnieuw.

## Waarom dit veilig is

- **Alleen gegevens, geen code.** Het model kan niets anders aanleveren dan een type, teksten en getallen.
  Er wordt geen HTML, JavaScript of SVG van het model uitgevoerd of ingevoegd. Onbekende velden worden geweigerd.
- **Geen externe dienst.** De grafiek wordt in de browser getekend door code uit deze repository
  ([chart-render.js](../overlay/src/shared/chart-render.js)). Er is geen externe bibliotheek, geen CDN
  en er gaan geen cijfers naar een andere partij.
- **Twee keer gecontroleerd.** De server en de browser gebruiken exact dezelfde controle
  ([chart-spec.js](../overlay/src/shared/chart-spec.js)); een test bewaakt dat beide kopieën gelijk blijven.
  De browser vertrouwt het model dus niet: ook een blok dat het model zelf verzint, moet door de controle.
- **Tekst blijft tekst.** Titels en labels worden als platte tekst geplaatst. Stuurtekens en onzichtbare
  richtingstekens worden geweigerd. Een titel als `<script>` verschijnt letterlijk als tekst.
- **Begrensd.** Maximaal 16 KiB per grafiek, 8 reeksen, 60 categorieën, 480 datapunten en 8 delen in een
  cirkel- of ringdiagram.
- **Ongeldig is zichtbaar.** Kan een blok niet getekend worden, dan blijft de oorspronkelijke tekst staan met
  een korte melding eronder. Er verdwijnt nooit inhoud.
- **CSV-download.** Cellen die een spreadsheet als formule zou kunnen lezen, krijgen een apostrof ervoor.

De grafiek is zo betrouwbaar als de cijfers die het model aanlevert. De toolbeschrijving draagt het model op
alleen cijfers te gebruiken die de gebruiker gaf of die uit een document of toolresultaat komen, en de bron te
noemen. Dat is een instructie, geen garantie: gebruikers moeten de cijfers blijven controleren. De tabel onder
de grafiek maakt dat eenvoudig.

## Aan- en uitzetten

De volgorde is: **keuze in GovChat Admin → omgevingsvariabele → standaard (aan)**.

| Waar | Instelling |
|---|---|
| GovChat Admin → Assistent en modellen → Hulpmiddelen in de chat | Vinkje **Grafieken en kerncijfers in de chat** |
| `.env` | `N8N_ORCHESTRATOR_ENABLE_CHART` (`true` of `false`, standaard `true`) |

Een opgeslagen keuze in het beheerpaneel wint van de omgevingsvariabele. De omgevingsvariabele geldt voor de
service **govchat-overlay-admin** en moet letterlijk `true` of `false` zijn.

Staat de functie uit, dan:

- krijgt het model de tool niet aangeboden, ook niet in een lopend gesprek;
- weigert de server een aanroep met `TOOL_DISABLED`;
- tekent de chat geen grafieken meer. Bestaande grafiekblokken in oudere gesprekken zijn dan als tekst te zien.

Draait het admin-overlayprofiel niet, dan is er geen gepubliceerde configuratie en staat de functie uit.
Na een wijziging in het beheerpaneel hoeft niets herstart te worden; gebruikers herladen de chatpagina.

## Wat gebruikers kunnen vragen

| Type | Geschikt voor | Bijzonderheden |
|---|---|---|
| `staaf` | Waarden vergelijken | Meerdere reeksen naast elkaar, of gestapeld met `gestapeld` |
| `balk` | Rangorde of lange labels | Liggende staven |
| `lijn` | Verloop in de tijd | Een ontbrekend punt mag `null` zijn |
| `vlak` | Verloop met nadruk op omvang | Ook gestapeld |
| `cirkel`, `ring` | Delen van één geheel | Eén reeks, maximaal 8 delen, geen negatieve waarden |
| `kerncijfers` | Enkele losse cijfers | Tegels met label, waarde, eenheid en toelichting |

Optionele velden: `ondertitel`, `eenheid` (zoals `€`, `%` of `inwoners`), `x_as`, `y_as`, `bron` en `gestapeld`.
Getallen worden op de Nederlandse manier getoond (1.234,5). De grafiek volgt het lichte of donkere thema van
de chat; de PNG-download is altijd licht, met titel, legenda en bron erin, zodat hij in een document past.

Toegankelijkheid: elke grafiek heeft een tekstbeschrijving voor schermlezers en, behalve bij kerncijfers,
een tabelweergave met dezelfde cijfers. Reeksen zijn te onderscheiden via de legenda en de tabel, niet alleen via kleur. De kleurvolgorde is
gekozen op onderscheid bij kleurenblindheid.

## Uitrol

Deze functie raakt drie onderdelen. Voer de stappen uit tijdens een gepland moment.

1. **overlay-admin**: bouw de image opnieuw (`make rebuild-admin`). Bij het starten publiceert de service de
   configuratie inclusief de nieuwe schakelaar.
2. **n8n**: importeer en publiceer de nieuwe subworkflow
   [govchat-utility-chart.json](../agents/n8n/workflows/govchat-utility-chart.json) en de bijgewerkte
   [orkestrator](../agents/n8n/workflows/algemeen/orchestrator-litellm.json). Importeer bij een bestaande
   installatie gericht deze twee bestanden; `make reload-workflows` herimporteert alle workflows en overschrijft
   lokale aanpassingen. Herstart daarna n8n en de runners, zodat de bijgewerkte
   [toolpolicy](../scripts/n8n-orchestrator-tool-policy.js) geladen wordt.
3. **Overlay**: de bestanden in `overlay/src/` worden direct door nginx geserveerd; er is geen build nodig.
   Gebruikers herladen de chatpagina.

Workflow-id's en webhookpaden van bestaande workflows zijn niet gewijzigd. De nieuwe subworkflow heeft id
`govchat-utility-chart`, alleen een Execute Workflow Trigger en geen webhook. Een oudere gepubliceerde
configuratie zonder de nieuwe schakelaar blijft geldig voor de andere tools; de grafiektool staat dan uit
totdat de overlay-admin opnieuw gepubliceerd heeft.

Terugdraaien: zet het vinkje uit. Dat is direct effectief en vereist geen herimport.

## Intern contract

`POST /api/orchestrator/tools/chart` op de overlay-admin, met dezelfde interne authenticatie en foutvorm als de
andere [utility-tools](orchestrator-utility-tools.md). De body is de grafiekbeschrijving. Een geslaagd antwoord:

```json
{"ok":true,"tool":"chart","type":"staaf","markdown":"```grafiek\n{...}\n```","instructie":"Neem het veld markdown exact en volledig over ..."}
```

Een afgekeurde beschrijving geeft HTTP 400 met `INVALID_INPUT` en een Nederlandse uitleg, zodat het model de
invoer kan corrigeren. De tool doet geen bronaanvragen en slaat niets op.

## Tests

- [Server, configuratie, policy en workflow](../tests/orchestrator/utility-chart.test.js)
- [Weergave en veiligheid van de browsercode](../tests/overlay/charts.test.js)
- Toolkeuze: de cases `grafiek-*` in [cases.json](../tests/orchestrator/llm-eval/cases.json)

## Bekende beperkingen

- De weergave hangt aan de manier waarop LibreChat codeblokken opbouwt (gecontroleerd met v0.8.8). Controleer
  de grafieken na een LibreChat-upgrade. Werkt de koppeling niet meer, dan blijven de blokken als tekst zichtbaar.
- Geen spreidingsdiagrammen, kaarten of gecombineerde grafieken met twee assen.
- Bij cijfers die een tool als [dataset](datasets.md) heeft bewaard, bouwt de server het grafiekblok uit de
  opgeslagen cijfers. Het model typt de cijfers dan niet over, maar neemt het blok nog wel over in zijn antwoord.
- Het model moet het blok letterlijk overnemen. Past het model het blok aan, dan controleert de browser het
  opnieuw en toont bij een fout de tekst met een melding.
