# Openbesluitvorming: openbare Limburg-documentlinks

De Limburg-bron levert download-URL's via iBabs. De zoekworkflow en documentworker
zetten die voor geldige Limburg-document-ID's om naar de officiële provinciale
webpreview: `Agenda/Document` voor vergaderstukken en `Reports/Document` voor
rapportstukken, waaronder moties, amendementen en ingekomen stukken.
`Document/View` downloadt het bestand en wordt nooit als previewfallback gebruikt.
Ontbrekende rapportcontext wordt uit de publieke portaalzoekdata gehaald, met
een exacte document-UUID-controle; een titel is uitsluitend een zoekterm.

`public_url` en `original_url` verwijzen naar de openbare viewer; de oorspronkelijke
downloadverwijzing blijft bewaard als `original_download_url` en de ingeste bron
blijft intact in `source_payload`. Andere bronnen en ongeldige ID's worden niet
herschreven. Expliciete geldige agenda-/rapportviewerlinks blijven behouden.
Als geen betrouwbare previewcontext beschikbaar is, blijven `public_url` en
`original_url` null en geeft `preview_status` de beperking aan. Downloadlinks
blijven uitsluitend downloadprovenance en zijn geen gewone bronverwijzing.

De zelfvoorzienende helper staat in `scripts/openbesluitvorming-public-links.js`.
Na wijzigingen kun je beide workflowexports opnieuw genereren met Node.js 22+:

```sh
node scripts/openbesluitvorming-preview-workflow.js
node --test tests/agents/openbesluitvorming-public-links.test.js tests/agents/openbesluitvorming-preview-workflow.test.js
```

Importeer gewijzigde exports volgens je normale n8n-deploymentprocedure. De
zoekworkflow ondersteunt ook bestaande, nog niet gemigreerde Qdrant-payloads;
een databackfill is daarom niet nodig om nieuwe zoekresultaten te corrigeren.
De laatste zoekstap resolveert alleen ontbrekende previews voor reeds geselecteerde
documenten; filters, rangschikking en documentinhoud blijven ongewijzigd.
De Python-ingest bewaart succesvolle portaalrelaties in een private 30-dagen-cache
en in afgeleide `preview_context`/`report_id`-metadata, zonder bronrecords te wijzigen.
Zie [dekkingsonderzoek en uitrol](openbesluitvorming-preview-validation.md).

## Optionele backfill

Voor ontbrekende rapportrelaties gebruik je de expliciete metadata-aanvulling:

```bat
python scripts/openbesluitvorming-preview-enrich.py index --index C:/private/limburg-preview-index.sqlite
python scripts/openbesluitvorming-preview-enrich.py enrich --index C:/private/limburg-preview-index.sqlite --collection YOUR_COLLECTION
python scripts/openbesluitvorming-preview-enrich.py enrich --index C:/private/limburg-preview-index.sqlite --collection YOUR_COLLECTION --apply --backup C:/private/new-preview-backup.sqlite
```

De eerste opdracht leest alleen het publieke portaal. Zonder `--list-id` scant
hij alle documentcategorieën; herhaal die optie met actuele portaalcategorie-UUID's
om de scope bewust te beperken. De tweede opdracht is een dry-run: alleen een
exacte UUID-join met een volledig opgebouwde index mag patches voorstellen.
De derde opdracht vereist een expliciete collectie en een nieuw backupbestand
buiten de repository. Stel `OBV_QDRANT_URL` en eventueel `OBV_QDRANT_API_KEY` in.
Er worden geen tekst, vectoren, embeddings, bronrecords of collectiealiassen gewijzigd.
Coordineer toepassing met de beheerder zodat er geen gelijktijdige metadatawriter is.

Een onderbroken portaalindex wordt niet gebruikt; indexeren start bij een nieuwe
poging opnieuw. Een onderbroken toepassing kun je idempotent herhalen met een
nieuw backupbestand. Bewaar **alle** backups, ook van onderbroken pogingen.
De backup bewaart per punt eerdere waarden en afwezige velden vóór de remote
schrijfactie; bij rollback moeten eerdere waarden worden hersteld en voorheen
afwezige velden worden verwijderd. Controleer eerst op latere wijzigingen.
Een ontbrekende acknowledgement kan betekenen dat een patch toch is toegepast;
`applied=0` in de backup is geen bewijs dat een remote write niet heeft plaatsgevonden.

De oudere URL-normalisatie hieronder kan bekende context omzetten, maar haalt
geen ontbrekende rapport-ID's op. Gebruik daarvoor de index/UUID-join hierboven.

Gebruik alleen je eigen Qdrant-service, kies expliciet de juiste collectie en
bekijk eerst de dry-run. De voorbeeldnamen hieronder zijn geen productieadvies:

```sh
export QDRANT_URL='http://localhost:6333'
export QDRANT_COLLECTION='your_collection'
node scripts/openbesluitvorming-public-links.js --backfill
node scripts/openbesluitvorming-public-links.js --backfill --apply --backup /secure/private/limburg-links-before.jsonl
```

Voor een beveiligde Qdrant-service kun je `QDRANT_API_KEY` via de omgeving
doorgeven. Gebruik een bereikbare interne URL of lokale tunnel, niet een
onbeveiligde publieke beheerpoort. Zonder `--apply` worden alleen punten gelezen
en tellingen getoond. Toepassen vereist een expliciete collectie en een nieuw
backupbestand; een bestaand bestand wordt nooit overschreven. De backup heeft
modus 0600 en wordt vóór elke batch duurzaam weggeschreven. Iedere regel bevat
het punt-ID, eerdere veldwaarden en de namen van voorheen ontbrekende velden.
Een rollback moet die eerdere waarden terugzetten én die ontbrekende velden
verwijderen; doe dit alleen na controle op eventuele latere wijzigingen.

Backups bevatten bronmetadata: bewaar ze buiten Git en buiten publiek geserveerde
mappen. Het script verandert geen vectoren of overige payloadvelden. Een fout
kan een gedeeltelijk toegepaste migratie opleveren; gebruik de backup bij herstel.
