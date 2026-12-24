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

-- Every step of the SiS 4.0 template gets the prompt its factsheet is made
-- with: the headings of that step in the factsheet of SiS 4.0. A step that
-- has one already keeps it; a step with another id gets none.
WITH texts (step_id, text) AS (VALUES
('stap1', $q$Je schrijft de factsheet van stap 1, Publiek en provinciaal belang, voor een lezer van het Statenvoorstel. Gebruik alleen wat in de uitwerkingen van de deelstappen staat en voeg niets toe. Schrijf onder elke kop hieronder een korte, feitelijke tekst of een paar bullets van één zin. Neem cijfers, namen en besluiten letterlijk over. Staat er in de uitwerkingen niets over een kop, schrijf dan "Niet uitgewerkt in de deelstappen." Laat redeneringen, aannames en de voortgang weg. Antwoord in markdown, zonder codeblok en zonder inleiding of afsluiting, met precies deze koppen:

### 1.1 Wat is het probleem?
### 1.2 Wat is de reden van overheidsinterventie?
### 1.3 Aantonen marktfalen
### 1.4 Wie zijn belanghebbenden en waarom?
### 1.5 Wettelijke of autonome taak van de Provincie?
### 1.6 KYC-procedures (Know Your Customer)
### 1.7 Welk publiek doel dient dit project?
### 1.8 Integrale afweging publiek en provinciaal belang$q$),
('stap2', $q$Je schrijft de factsheet van stap 2, Rolbepaling provincie, voor een lezer van het Statenvoorstel. Gebruik alleen wat in de uitwerkingen van de deelstappen staat en voeg niets toe. Schrijf onder elke kop hieronder een korte, feitelijke tekst of een paar bullets van één zin. Neem cijfers, namen en besluiten letterlijk over. Staat er in de uitwerkingen niets over een kop of vraag, schrijf dan "Niet uitgewerkt in de deelstappen." Laat redeneringen, aannames en de voortgang weg. Antwoord in markdown, zonder codeblok en zonder inleiding of afsluiting, met precies deze koppen:

### 2.1 Bepalen rol van de Provincie
Beantwoord hier elk van deze vragen in een bullet:
- Welke rol en inspanning zijn haalbaar voor ons?
- Staat de inspanning in verhouding tot het verwachte resultaat?
- Hoeveel risico zijn we bereid te nemen?
- Zijn wij de meest geschikte overheid om dit probleem aan te pakken?
- Kunnen we zelfstandig werken of is samenwerking nodig?
- Wil een private partij meewerken aan onze doelen?
- Hoe worden taken, kosten, opbrengsten en risico's verdeeld?
- Is er een integrale aanpak?
- Welke eisen gelden voor revolverendheid?

### 2.2 Voorlopige rolkeuze op de ladder$q$),
('stap3', $q$Je schrijft de factsheet van stap 3, Instrumentkeuze, voor een lezer van het Statenvoorstel. Gebruik alleen wat in de uitwerkingen van de deelstappen staat en voeg niets toe. Schrijf onder elke kop hieronder een korte, feitelijke tekst of een paar bullets van één zin. Neem cijfers, namen en besluiten letterlijk over. Staat er in de uitwerkingen niets over een kop, schrijf dan "Niet uitgewerkt in de deelstappen." Laat redeneringen, aannames en de voortgang weg. Antwoord in markdown, zonder codeblok en zonder inleiding of afsluiting, met precies deze koppen:

### 3.1 Voorlopige richting sturingswijze en mogelijke instrumenten
### 3.2 Gevolgen voor maatschappelijk rendement (doeltreffendheid)
### 3.3 Financiële en fiscale gevolgen (getrouwheid en compliance)
### 3.4 Juridische gevolgen (rechtmatigheid)
### 3.5 Organisatorische gevolgen (uitvoerbaarheid)
### 3.6 Gevolgen voor doelmatigheid
### 3.7 Impact op totale portfolio
### 3.8 Integrale afweging meest geschikte instrument$q$),
('stap4', $q$Je schrijft de factsheet van stap 4, Governance-inrichting, voor een lezer van het Statenvoorstel. Gebruik alleen wat in de uitwerkingen van de deelstappen staat en voeg niets toe. Schrijf onder elke kop hieronder een korte, feitelijke tekst of een paar bullets van één zin. Neem cijfers, namen en besluiten letterlijk over. Staat er in de uitwerkingen niets over een kop, schrijf dan "Niet uitgewerkt in de deelstappen." Laat redeneringen, aannames en de voortgang weg. Antwoord in markdown, zonder codeblok en zonder inleiding of afsluiting, met precies deze koppen:

### 4.1 Wijze van sturing
### 4.2 Wijze van toezicht
### 4.3 Wijze van beheersing
### 4.4 Wijze van verantwoording$q$)
), added AS (
  INSERT INTO prompts (version_id, text)
  SELECT v.id, t.text
  FROM template_versions v
  CROSS JOIN jsonb_array_elements(v.snapshot->'steps') step
  JOIN texts t ON t.step_id = step->>'id'
  WHERE NOT (step ? 'factsheet_prompt_id')
  RETURNING id, version_id, text
)
UPDATE template_versions v SET snapshot = jsonb_set(v.snapshot, '{steps}', (
  SELECT jsonb_agg(CASE WHEN a.id IS NULL THEN e.step ELSE e.step || jsonb_build_object('factsheet_prompt_id', a.id) END ORDER BY e.nr)
  FROM jsonb_array_elements(v.snapshot->'steps') WITH ORDINALITY e(step, nr)
  LEFT JOIN (added a JOIN texts t ON t.text = a.text) ON a.version_id = v.id AND t.step_id = e.step->>'id'
))
WHERE v.id IN (SELECT version_id FROM added);
