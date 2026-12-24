-- The factsheet of a step: a short version of the reports of its substeps,
-- made when the user asks for it. A case has one per step; a new one
-- replaces the old one.

CREATE TABLE IF NOT EXISTS factsheets (
  case_id text NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  step_id text NOT NULL,
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, step_id)
);

-- Every template version gets the three texts the factsheet is made with:
-- the prompt, an example and the guidelines. A version that has one already
-- keeps it.
WITH added AS (
  INSERT INTO prompts (version_id, text)
  SELECT id, $q$Je schrijft de factsheet van één stap van Beleidskompas. Je krijgt de uitwerkingen van alle deelstappen van die stap. Vat ze samen tot een korte, feitelijke factsheet voor een lezer van het Statenvoorstel: wat is er per deelstap vastgesteld, en wat volgt daaruit. Volg de richtlijnen. Het voorbeeld laat alleen de toon en het detailniveau zien; de opbouw volgt uit de deelstappen van deze stap. Antwoord in markdown, zonder codeblok en zonder inleiding of afsluiting.$q$
  FROM template_versions WHERE NOT (snapshot ? 'factsheet_prompt_id')
  RETURNING id, version_id
)
UPDATE template_versions v SET snapshot = v.snapshot || jsonb_build_object('factsheet_prompt_id', added.id)
FROM added WHERE v.id = added.version_id;

WITH added AS (
  INSERT INTO prompts (version_id, text)
  SELECT id, $q$### Probleemanalyse
- De provincie wil de CO2-uitstoot van haar eigen gebouwen in 2030 met 55% verminderen ten opzichte van 2019.[^1]
- Een derde van de gebouwen heeft energielabel D of slechter; daar zit het grootste deel van de uitstoot.[^2]

### Doelen
- Alle eigen gebouwen hebben in 2030 ten minste energielabel A.
- De verduurzaming past binnen het bestaande onderhoudsbudget tot en met 2027.

### Betrokkenen
- Gebouwbeheer voert uit, de afdeling Klimaat stelt de eisen, Gedeputeerde Staten besluiten over het budget.$q$
  FROM template_versions WHERE NOT (snapshot ? 'factsheet_example_id')
  RETURNING id, version_id
)
UPDATE template_versions v SET snapshot = v.snapshot || jsonb_build_object('factsheet_example_id', added.id)
FROM added WHERE v.id = added.version_id;

WITH added AS (
  INSERT INTO prompts (version_id, text)
  SELECT id, $q$Gebruik alleen wat in de uitwerkingen staat; voeg niets toe.
Kort en feitelijk: één kop per deelstap en per kop een paar bullets van één zin.
Laat redeneringen, aannames en de voortgang weg.
Neem cijfers, namen en besluiten letterlijk over.
Schrijf in de taal van een Statenvoorstel: zakelijk, zonder jargon van het hulpmiddel.$q$
  FROM template_versions WHERE NOT (snapshot ? 'factsheet_guidelines_id')
  RETURNING id, version_id
)
UPDATE template_versions v SET snapshot = v.snapshot || jsonb_build_object('factsheet_guidelines_id', added.id)
FROM added WHERE v.id = added.version_id;
