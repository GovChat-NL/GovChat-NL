# Europese aanbestedingen zoeken in TED

De assistent kan aanbestedingen zoeken in TED (Tenders Electronic Daily), het publicatieblad van de EU voor
aankondigingen en gunningen boven de Europese drempels. Inkopers zien zo wat andere overheden in Nederland en
Europa hebben aanbesteed of gegund, en bij wie. De bron is de open zoek-API van TED (`api.ted.europa.eu`, versie 3,
geen sleutel).

De tool staat **standaard uit**. Zie ook het [overzicht van externe koppelingen](externe-koppelingen.md).

## Wat de tool doet

`{"action":"zoeken","zoekterm":"laadpalen","land":"NLD","koper":"provincie","soort":"gunning","van":"2025-01-01"}`

| Veld | Betekenis |
| --- | --- |
| `zoekterm` | Eén tot drie woorden, gezocht in de volledige tekst. Aankondigingen staan vaak in de taal van het land. |
| `cpv` | Een of meer CPV-codes van acht cijfers. Geef een zoekterm of een CPV-code. |
| `land` | Landcode van drie letters (NLD, BEL, DEU). Zonder land geldt het standaardland van de beheerder, of heel Europa. |
| `soort` | `aankondiging`, `gunning`, `vooraankondiging` of `marktconsultatie`. |
| `koper` | Deel van de naam van de aanbestedende dienst, zoals *provincie*. De naam gaat mee in de zoekvraag aan TED, zodat ook oudere aankondigingen van die koper meetellen. |
| `van`, `tot` | Publicatiedatum. Standaard de laatste twee jaar. |

Per aanbesteding krijgt het model het publicatienummer, de titel, de koper, het land, de datum, de soort, de
CPV-codes en een link naar de aankondiging op ted.europa.eu.

De zoekvraag aan TED bouwt de tool zelf op uit gecontroleerde onderdelen. Vrije tekst van het model gaat er
alleen in als losse woorden; operatoren uit de zoektaal van TED worden eruit gehaald.

## TenderNed

Nederlandse aanbestedingen boven de Europese drempels publiceert TenderNed ook in TED. Kleinere opdrachten staan
alleen op TenderNed; die vallen buiten deze tool en blijven bij het roadmapitem TenderNed. Het antwoord zegt dat.

## Instellingen

| Instelling | Omgevingsvariabele | Standaard |
| --- | --- | --- |
| Aan of uit | `N8N_ORCHESTRATOR_ENABLE_TED` | `false` |
| Maximaal aantal aanbestedingen per antwoord (1 tot 25) | `TED_MAX_RESULTS` | `10` |
| Standaardland (landcode van drie letters of leeg) | `TED_DEFAULT_COUNTRY` | leeg |
| Adres van de bron (alleen omgeving) | `TED_API_BASE_URL` | `https://api.ted.europa.eu` |
