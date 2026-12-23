-- The orchestrator calls every step agent through one tool, stap_agent, and
-- names the step by its id. The orchestrator prompt says so.
-- Only the sentences that mention calling a step agent change. A prompt in
-- which an administrator rewrote those sentences stays as it is.

UPDATE prompts SET text = replace(replace(replace(text,
  $q$daarvoor roep je met een tool de agent van die stap aan. Er is per stap een agent:
{{steps}}$q$,
  $q$daarvoor roep je met de tool stap_agent de agent van die stap aan, met als step_id het id van die stap. De stappen, elk met hun id:
{{steps}}$q$),
  $q$roep dan altijd de agent aan van de stap waar X bij hoort (deelstap 3.2 hoort bij stap 3), met substep_label X$q$,
  $q$roep dan altijd de agent aan van de stap waar X bij hoort (deelstap 3.2 hoort bij stap 3), met als step_id het id van die stap, als substep_label X$q$),
  $q$roep dan de agent aan van de stap waar de vraag over gaat, met het hele bericht$q$,
  $q$roep dan de agent aan van de stap waar de vraag over gaat, met als step_id het id van die stap, het hele bericht$q$)
WHERE text LIKE '%{{steps}}%';
