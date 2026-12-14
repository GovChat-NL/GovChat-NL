# OpenBesluitvorming: configureerbare iBabs-documentpreviews

GovChat blijft een n8n/Qdrant-installatie. De optionele previewadapter gebruikt
de publieke iBabs-portaalzoekdata om ontbrekende rapport-/agendarelaties aan te vullen.
Hij is standaard uitgeschakeld, werkt alleen voor de server-side gekozen bron
en voegt geen webservice of alternatieve documentdatabase toe.

## Configuratie

| Instelling | Default | Betekenis |
| --- | --- | --- |
| OBV_PREVIEW_ADAPTER | none | `ibabs_public_portal` activeert de adapter. |
| OBV_PREVIEW_SOURCE_KEY | leeg | Exacte broncode van de geïndexeerde iBabs-documenten. |
| OBV_PREVIEW_PORTAL_URL | leeg | Officieel HTTPS-publieksportaal voor die bron. |

Voor een Limburg-installatie voeg je aan de bestaande private configuratie toe:

```dotenv
OBV_PREVIEW_ADAPTER=ibabs_public_portal
OBV_PREVIEW_SOURCE_KEY=provincie_limburg
OBV_PREVIEW_PORTAL_URL=https://limburg.bestuurlijkeinformatie.nl
```

Dit configureert alleen de previewadapter; collectie, bronafbakening, embeddings,
Qdrant-toegang en ingest-run blijven de al gekozen serverinstellingen.
Een andere iBabs-bron kiest haar eigen broncode en officiële portaalhost.
Er zijn geen collectienamen, lokale onderzoeksbestanden of meetcijfers nodig.

Dezelfde drie instellingen worden door Compose aan n8n, de externe task runners
en de bestaande Python-ingest doorgegeven. Onbekende adapters of onvolledige
actieve configuratie worden geweigerd. Toegestaan zijn alleen
`https://<naam>.bestuurlijkeinformatie.nl`, zonder credentials, poort, extra pad,
query of fragment. Er worden geen URL's uit model-/browserinput gebruikt.

## Sync en uitrol op de server

Gebruik voor alle onderstaande opdrachten **dezelfde Compose-projectnaam,
configuratiebestanden en env-file als de bestaande serverdeployment**.
Start geen tweede project en verwijder geen volumes.

1. Synchroniseer de gemergede ontwikkelbranch volgens de normale serverprocedure.
2. Voeg de drie instellingen hierboven toe; behoud de bestaande collectie en bron.
3. Build de ingestimage, zonder ingest te starten:

   ```sh
   docker compose build openbesluitvorming-ingest
   ```

4. Importeer de gewijzigde workflowexports met de bestaande bootstrapprocedure:

   ```sh
   AGENTS_BOOTSTRAP_FORCE=true docker compose up -d --force-recreate n8n-bootstrap
   docker compose wait n8n-bootstrap
   docker compose up -d --force-recreate n8n n8n-runners
   ```

   De importflag geldt alleen voor deze opdracht; laat de permanente flag uit.
   Het opnieuw aanmaken van n8n en runners zorgt dat zij de nieuwe env-instellingen
   én geïmporteerde workflows laden. Deze normale bootstrap importeert alle
   repository-workflows; voer dit uit tijdens het gebruikelijke deploymentmoment.
   Workflow-ID's en zoekfilters blijven behouden. Sync/restart alleen herimporteert
   bestaande workflows niet automatisch als de bootstrapmarker al bestaat.

5. Controleer een bekend rapportstuk en een vergaderstuk via GovChat. De bronlink
   moet de webpreview openen, niet direct een bestand downloaden. Verifieer bij
   een fout eerst de adapterconfiguratie en portaalbereikbaarheid.

Voor nieuwe ingest wordt dezelfde image/configuratie gebruikt door de bestaande
ingestprocedure. Deze PR start geen volledige ingest, verandert geen planning en
maakt geen nieuwe collectie. Bestaande documenten hoeven niet opnieuw embedded
te worden: de zoekworkflow kan ontbrekende context voor geselecteerde stukken opvragen.

## Linkcontract en beperkingen

- De titel vindt alleen kandidaten; de document-UUID moet exact overeenkomen.
- Rapport-itemrelaties geven een `Reports/Document`-preview; agendarelatiegegevens
  geven een `Agenda/Document`-preview. Een rapportcategorie is geen rapport-item.
- iBabs bewaart een stuk bij een agendapunt en hetzelfde stuk in een rapportlijst
  (zoals Ingekomen stukken) als twee documenten met verschillende ID's. Heeft het
  exacte document alleen agendarelaties, dan krijgt de `Reports/Document`-preview
  van de rapportkopie voorrang, mits er precies één ander resultaat is met dezelfde
  titel en extensie en een rapportrelatie. Zo niet, dan blijft de agendapreview staan.
  De zoekstap probeert dit ook voor al opgeslagen agendalinks; herindexeren is niet nodig.
- Meerdere bewezen parentrelaties mogen één deterministisch gekozen preview geven;
  dubbele documentidentiteiten, verkeerde UUID's of afgekapt gevonden identiteiten niet.
- De geconfigureerde bron krijgt previewlinks in `public_url` en `original_url`;
  oorspronkelijke downloads blijven afzonderlijk bewaard. De toolbeschrijving
  geeft voorkeur aan de preview en biedt downloads alleen op expliciet verzoek aan.
- Onbekende context of portaalfouten laten voor die bron de previewvelden null;
  `preview_status` verklaart de beperking. Er wordt geen ID verzonnen en
  `Document/View` wordt geen automatische previewfallback.
- Andere bronnen worden niet door deze adapter gewijzigd. Bij adapter `none`
  doet de zoekstap geen requests en verandert hij de bestaande resultaten niet.

De zoekstap heeft maximaal twee gelijktijdige requests, drie kandidaatpagina's
per document en een totaal tijdsbudget. De bestaande Python-ingest bewaart
succesvolle lookups tijdelijk in een bron-/portaalgebonden private SQLite-cache
onder haar bestaande state-volume. Die cache is geen vereiste om op een andere
server te starten; hij wordt daar opnieuw opgebouwd. Portaalfouten verhinderen
documentindexering niet. Bereikbaarheid en actuele bronrelaties blijven externe
afhankelijkheden; een gegarandeerde preview voor ieder document wordt niet beloofd.

## Optionele metadata-aanvulling voor bestaande data

Dit is niet nodig voor de gewone sync/zoekwerking, maar vermindert lookups bij
latere zoekvragen. De operator voert de tool uit met dezelfde drie adapterinstellingen
en de bedoelde Qdrant-URL/sleutel. Gebruik een Python-omgeving en een private
directory **buiten de repository**; index en backups mogen niet publiek worden geserveerd.

```sh
python scripts/openbesluitvorming-preview-enrich.py index --index /private/preview-index.sqlite
python scripts/openbesluitvorming-preview-enrich.py enrich --index /private/preview-index.sqlite --collection YOUR_EXISTING_COLLECTION
```

Stel voor deze tool `OBV_QDRANT_URL` en zo nodig `OBV_QDRANT_API_KEY` in. De eerste
opdracht leest het gekozen portaal; de tweede is een dry-run. Indexmetadata moet
bij dezelfde adapter, bron en portaal horen. Alleen exacte UUID-joins met een
volledige index mogen wijzigingen voorstellen. Er worden geen tekst of vectoren
opgehaald en geen embeddings, bronrecords of collectiealiassen gewijzigd.
Een opgeslagen `Agenda/Document`-link wordt alleen vervangen als de index voor dat
document een rapportweergave bewijst (ook via de unieke rapportkopie met dezelfde
titel en extensie). Dit is de route als de zoekworkflow het portaal niet kan bereiken.

Na controle door de beheerder kan dezelfde tweede opdracht expliciet worden
toegepast met `--apply --backup /private/new-preview-backup.sqlite`.
Dit vereist een bestaande, expliciet gekozen collectie en een nieuw backupbestand.
Coordineer toepassing zodat geen gelijktijdige metadatawriter actief is.

Backups bewaren eerdere waarden én voorheen afwezige velden duurzaam vóór iedere
remote schrijfactie. Bij rollback worden die waarden hersteld en voorheen afwezige
velden verwijderd, na controle op latere wijzigingen. Een ontbrekende acknowledgement
bewijst niet dat een patch niet is toegepast. Bewaar ook backups van onderbroken
pogingen; herhaal toepassing idempotent met een nieuw backupbestand.
Een onderbroken index wordt niet gebruikt en wordt bij een nieuwe poging opnieuw opgebouwd.
