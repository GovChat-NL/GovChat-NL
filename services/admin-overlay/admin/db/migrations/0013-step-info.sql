-- The explanation behind the info button of a step (info, markdown) is now
-- part of the step in the template. The steps stap1 to stap4 of every
-- version that have none get the texts the page used to show, the same as
-- INFO in agents/beleidskompas/template.js. The admin service publishes the
-- live version again when it starts, after the migrations.

WITH texts(id, info) AS (VALUES
  ('stap1', $$## Waar gaat deze stap over?
Toets of het vraagstuk publiek relevant is, binnen provinciale wettelijke taken valt en expliciet past binnen coalitieakkoord en beleidskaders.

## Checkvragen
- Welk concreet maatschappelijk probleem wil je oplossen?
- Wie ondervindt nadeel als de provincie niet handelt?
- Welke wettelijke of bestuurlijke grondslag legitimeert provinciaal handelen?

## Diepere vragen
- Welke groepen hebben conflicterende belangen en waarom?
- Welke juridische, financiële en organisatorische randvoorwaarden begrenzen het handelen?$$),
  ('stap2', $$## Waar gaat deze stap over?
Onderbouw waarom een rol passend is bij doel, bevoegdheid, bestuurlijke context en uitvoerbaarheid. Combineer rollen alleen als dit uitlegbaar en bestuurbaar is.

## Checkvragen
- Welke rol heeft de hoogste effectiviteit gegeven urgentie en mandaat?
- Welke rol biedt de beste balans tussen impact, kosten en bestuurlijke haalbaarheid?
- Is een rolcombinatie nodig of ontstaat dan juist complexiteit?

## Diepere vragen
- Welke governance-risico’s ontstaan bij deze rolkeuze?
- Welke afhankelijkheden met ketenpartners zijn kritiek?$$),
  ('stap3', $$## Waar gaat deze stap over?
Gebruik de Provinciale Instrumentenkoffer en beoordeel instrumenten op effectiviteit, uitvoerbaarheid, juridische robuustheid, betaalbaarheid en maatschappelijke impact.

## Checkvragen
- Welke instrumenten zijn realistisch beschikbaar binnen planning en capaciteit?
- Wat is het voorkeursinstrument en waarom?
- Welke twee alternatieven zijn serieus en bestuurlijk verdedigbaar?

## Diepere vragen
- Welke risico’s, neveneffecten en mitigerende maatregelen horen per optie?
- Welke bron onderbouwt elke score of aanname?$$),
  ('stap4', $$## Waar gaat deze stap over?
Sluit aan op hoofdstuk 10 van SiS 4.0 en het uitvoeringskader: wie stuurt, wie houdt toezicht, welke KPI’s gelden en hoe wordt verantwoord.

## Checkvragen
- Welke governance-structuur past bij het gekozen instrument?
- Hoe richt je besluitvorming, escalatie en verantwoordingslijnen in?
- Welke monitoring/KPI’s zijn nodig voor bestuurlijke bijsturing?

## Diepere vragen
- Welke governance-implicaties gelden voor alternatieve instrumenten?
- Welke kwaliteitspoorten en validatiestappen voorkómen ongecontroleerde AI-output?$$)
)
UPDATE template_versions SET snapshot = jsonb_set(snapshot, '{steps}', (
  SELECT jsonb_agg(CASE WHEN texts.id IS NULL OR step ? 'info' THEN step ELSE step || jsonb_build_object('info', texts.info) END ORDER BY n)
  FROM jsonb_array_elements(snapshot->'steps') WITH ORDINALITY AS s(step, n)
  LEFT JOIN texts ON texts.id = step->>'id'
))
WHERE jsonb_array_length(snapshot->'steps') > 0;
