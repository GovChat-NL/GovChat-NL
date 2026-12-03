# Limburg-documentpreviews: onderzoek en uitrol

## Volledige metadata-audit, 3 december 2026

Read-only audit van **56.475** geïndexeerde documenten in collectie
**limburg_full_20261111**, bron **provincie_limburg**, om 10:59 UTC.
221 scrollpagina's; exact hetzelfde documentaantal voor en na de scan;
56.475 unieke bron-ID's, geen dubbele documenten. Geen tekst/vectoren opgehaald.
Dit is de beschikbare lokale geïndexeerde scope, geen claim over een productie-installatie
of volledige dekking van het actuele provinciale portaal.

| Bruikbare opgeslagen context | Documenten | Aandeel |
| --- | ---: | ---: |
| Vergadering | 36.357 | 64,38% |
| Motie/amendement (rapportpreview) | 3.884 | 6,88% |
| Alleen organisatiecontext, geen previewrelatie | 16.234 | 28,75% |
| Totaal | 56.475 | 100% |

De percentages zijn afgerond. Alle 56.475 documenten hebben een niet-leeg
vergadermetadata-veld, maar een organisatiereferentie is **geen vergadering-ID**.
Bij 20.118 documenten ontbreekt vergaderingcontext (35,62%); 3.884 daarvan
hebben wel rapportcontext. In totaal hebben 40.241 documenten (71,25%) al een
syntactisch geldige previewlink. Dit is geen bereikbaarheidscontrole van alle URLs.

| Categorie zonder previewcontext | Documenten |
| --- | ---: |
| Ingekomen stukken | 11.733 |
| Schriftelijke vragen van Statenleden | 3.233 |
| Uitnodigingen | 1.268 |

Herhaal de audit met [het read-only auditscript](../scripts/openbesluitvorming-preview-audit.py),
met een expliciete collectie en de gewenste interne Qdrant-toegang.
De audit is geen transactionele snapshot: een gelijk aantal sluit wijzigingen
tijdens de scan niet uit. Referentietellingen en meervoudige categorielabels
kunnen overlappen; de hoofdgroepen zijn disjunct.

## Twee oorzaken in de repository

1. De linkhelper gebruikte een directe documentdownload wanneer de bron alleen
   organisatiecontext leverde. Voor de ontbrekende groep levert OpenBesluitvorming
   geen bruikbare rapport-itemrelatie; die ontbreekt niet alleen in de renderer.
2. De zoektoolbeschrijving instrueerde het model om oorspronkelijke document-
   **en downloadlinks** te citeren, ook als een previewlink beschikbaar was.

Het aangeleverde document **576fd279-fc64-456e-a319-db10aba1b4cf** is in de
publieke portaalzoekdata exact gekoppeld aan rapport-item
**79d4e0e6-695d-4214-acba-c04b0705dc33**. De rapport-itempagina bevat dezelfde
documentlink. ObjectType 5 is het rapport-item; ObjectType 8 is slechts de
rapportcategorie en mag niet als item-ID worden gebruikt.

De gegenereerde repository-zoekstap resolveerde dit voorbeeld live in 317 ms:
de gevonden preview gaf HTTP 200, HTML, geen download-header en bevatte de webviewer.
Deze test gebruikte geen chatmodel, embeddings of lokaal gepubliceerde workflow.

## Volledige portaalindex en exacte UUID-join

De publieke index van de drie ontbrekende categorieën is volledig gelezen:
**23.002 resultaten over 231 pagina's**, voltooid om 11:30 UTC. Vervolgens
zijn alle **56.475** geïndexeerde documenten in een metadata-only dry-run
vergeleken; **0 writes toegepast**.

| Onderzoeksstap | Previewcontext gevonden |
| --- | ---: |
| Bestaande context | 40.241 |
| Exacte join met de volledige categorie-index | 16.194 |
| Gerichte exact-ID-controle van de 40 restgevallen | 35 |
| Totaal bestaande of exact teruggevonden context | **56.470 (99,99%)** |
| Nog niet betrouwbaar gevonden | **5 (0,01%)** |

Van de oorspronkelijke 16.234 ontbrekende gevallen zijn **16.229 (99,97%)**
opgelost. Alle 40 aanvankelijke restgevallen waren ingekomen stukken:
33 hadden meerdere geldige rapportrelaties, één was in de gepagineerde index
duplicaat maar in de gerichte zoekrespons uniek, en één ontbrekende indexmatch
werd gericht teruggevonden. De overige vijf hadden geen exacte match in de
categorie-index of de beperkte gerichte lookup.

Meerdere bewezen rapport-/agendacontexten voor hetzelfde exacte document zijn
geen reden om een preview weg te laten. De resolver kiest deterministisch een
rapportcontext en vervolgens de laagste geldige UUID; zonder rapportcontext
kiest hij een agendacontext met alleen een bijpassend agenda-item-ID.
Twee verschillende rapportpreviews van een historisch restgeval zijn live
bevestigd als HTML-webviewer. Dubbele **documentidentiteiten** blijven fail-closed.

Een tijdelijke portaalfout in een tussenmeting is niet als ontbrekende context
geteld; de gerichte controle is opnieuw uitgevoerd met een onderzoeks-timeout.
Dit onderzoek toont beschikbaarheid van betrouwbare relaties, niet dat alle
56.470 previewpagina's individueel zijn bezocht of dat toekomstige portaalwijzigingen
nooit nieuwe ontbrekende gevallen veroorzaken. De vijf restgevallen zijn geen
bewijs dat een preview onmogelijk is. Er is geen Qdrant-patch toegepast.

## Oplossing en uitrol

- Python-ingest vult ontbrekende relaties via de publieke portaalzoekfunctie aan
  en bewaart de afgeleide context apart van de ongewijzigde bronrecords.
- De laatste zoekstap doet hetzelfde voor bestaande, nog niet aangevulde documenten.
  Titelzoeken levert alleen kandidaten; de document-UUID moet exact overeenkomen.
- Bestaande geldige previewlinks en vergadering-/motierelaties blijven behouden.
- De toolbeschrijving laat uitsluitend de openbare preview als Limburg-documentbron
  citeren. Downloadprovenance blijft beschikbaar voor expliciete downloadverzoeken.
- Onbekende, dubbel gevonden documentidentiteiten, afgekapt gevonden of ongeldige relaties leveren geen verzonnen
  link op. Fouten blokkeren documentindexering/zoekresultaten niet, maar worden als
  previewbeperking gemeld; een download wordt nooit opnieuw de gewone bronlink.

Zoekresolutie: twee gelijktijdige requests, maximaal 100 unieke geselecteerde
documenten, maximaal drie kandidaatpagina's per document, vier seconden per request
en twintig seconden totaal. Succesvolle ingest-lookups worden dertig dagen gecachet;
portal-/cachefouten worden niet permanent gecachet. Een voorbereide metadata-aanvulling
voorkomt extra portaalrequests voor bestaande documenten.

Build de ingestimage opnieuw (de nieuwe previewmodule wordt expliciet meegekopieerd)
en importeer de gewijzigde workflowexports volgens de normale deploymentprocedure.
Workflow-ID's en zoekfilters blijven ongewijzigd; er wordt niets automatisch
gepubliceerd of naar een actieve collectie geschreven.

Voor bestaande data: bouw een private portaalindex, voer eerst de dry-run uit en
pas pas na beheerdercontrole toe met een nieuw duurzaam backupbestand.
Zie [operatorinstructies](openbesluitvorming-public-links.md).

## Verificatie

- Offline regressies voor het aangeleverde voorbeeld, rapport- versus categorie-ID,
  agendarelatie, dubbele/verkeerde ID's, onbekende context, time-outs en provenance.
- Volledige agenttests in een geïsoleerde Linux-container: 117 geslaagd,
  3 optionele controles overgeslagen; 112 Python-preview-, ingest- en refreshtests geslaagd.
- Reproduceerbare workflowgeneratie en validatie van alle 25 workflowexports.
- Live read-only controle van het aangeleverde voorbeeld.

Er is tijdens dit onderzoek **geen metadata-aanvulling toegepast** en geen actieve
workflow gewijzigd. De audit meet opgeslagen context; uit het bestaan van previews
voor voorbeelden volgt nog geen gegarandeerde 100%-dekking voor alle documenten.
