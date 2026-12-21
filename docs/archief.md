# Archief en bewaartermijnen

GovChat-NL is een werkomgeving en geen archief. Gesprekken, uploads, transcripties en wat de apps maken, worden na een vaste termijn automatisch verwijderd. Wat bewaard moet blijven, hoort in het documentmanagementsysteem (DMS) of het e-depot van de organisatie. Dit document beschrijft wat GovChat-NL daarvoor meebrengt:

- medewerkers kunnen een gesprek, een Beleidskompas-casus of een transcriptie met uitwerkingen downloaden als **pakket voor het archief**, met metagegevens volgens MDTO;
- de beheerder stelt de **bewaartermijnen** in via `.env` en in GovChat Admin (het paneel gaat voor);
- elke opruimronde wordt **verantwoord**: wat er is vernietigd, met welke termijn en tot welk moment, in aantallen en zonder inhoud.

Voor de archivaris of informatiebeheerder staat de afweging per soort gegevens, en wat de organisatie zelf moet regelen, in [GovChat-NL en de Archiefwet](compliance/archiefwet.md).

## Bewaren voor het archief

### Een gesprek of casus

Boven een geopend gesprek staat de knop **Bewaren voor het archief** (een archiefdoos, naast de knoppen voor de handleiding en de apps). In het Beleidskompas staat dezelfde knop boven het gesprek van de casus. De medewerker krijgt een ZIP-bestand met:

| Bestand | Inhoud |
| --- | --- |
| `<titel>.md` | Het gesprek als leesbare tekst, op tijdsvolgorde |
| `<titel>.json` | Hetzelfde gesprek als gegevens: afzender, tijd en tekst per bericht, en de namen van bijlagen |
| `<titel>.mdto.xml` | Metagegevens van het gesprek als informatieobject (MDTO 1.0) |
| `<titel>.md.mdto.xml`, `<titel>.json.mdto.xml` | Metagegevens per bestand: omvang, formaat (PRONOM) en SHA-256-controlegetal |
| `LEESMIJ.txt` | Wat de medewerker met het pakket doet |

Bijlagen die bij het gesprek zijn geüpload, zitten niet in het pakket: die heeft de medewerker meestal zelf al, en ze kunnen groot zijn. Het pakket noemt wel hun namen. Denkstappen van een model komen niet in het pakket.

LibreChat controleert bij elke download of het gesprek van de medewerker is. Het beheerpaneel bewaart niets van het pakket: het wordt gemaakt en direct verstuurd.

### Een transcriptie met uitwerkingen

In Transcriptie staat onder **Exporteren** de keuze **Voor het archief (.zip)**. Het pakket bevat de transcriptie en de uitwerkingen (zoals notulen) als Word, Markdown en JSON, met dezelfde MDTO-metagegevens. De keuze *Tijden in transcriptie* geldt ook hier. Een collega met wie de transcriptie is gedeeld, kan het pakket ook maken.

### De metagegevens

De metagegevens volgen het XML-schema MDTO 1.0.1 van het Nationaal Archief. Een e-depot of DMS dat MDTO kent, kan ze overnemen. GovChat-NL vult in:

- het kenmerk en de naam van het gesprek of de transcriptie, de looptijd (eerste en laatste datum) en een omschrijving;
- de **archiefvormer** en, als die is ingesteld, het **kenmerk** (TOOI-adres of OIN);
- de **informatiecategorie**: de categorie uit de selectielijst die je hieronder instelt;
- de waardering en de beperking van het gebruik als *Nog niet bepaald*. GovChat-NL waardeert niet zelf: dat doet de organisatie bij het vastleggen in het DMS.

## Instellingen

Ga in GovChat Admin naar **Toegang en controle > Archief en bewaartermijnen**. Wat je daar opslaat, gaat voor de waarde in `.env`. Bij elke instelling staat waar de huidige waarde vandaan komt, met een knop om terug te gaan naar de serverwaarde. De pagina vraagt de rol *Volledig beheer* om te wijzigen.

| Instelling | Variabele in `.env` | Standaard | Toelichting |
| --- | --- | --- | --- |
| Gesprekken en berichten | `GOVCHAT_CHAT_RETENTION_HOURS` | 720 uur | Vanaf het laatste bericht. Zie het [bewaarbeleid](retention-policy.md) |
| Bestanden die gebruikers uploaden | `GOVCHAT_UPLOAD_RETENTION_DAYS` | 30 dagen | |
| Prompts in de promptbibliotheek | `GOVCHAT_PROMPT_RETENTION_DAYS` | 730 dagen | Vanaf de laatste wijziging |
| Afbeeldingen die GovChat heeft gemaakt | `GOVCHAT_GENERATED_IMAGE_RETENTION_DAYS` | 30 dagen | |
| Knop "Bewaren voor het archief" tonen | `GOVCHAT_ARCHIEF_KNOP` | aan | Zet je hem uit, dan verdwijnt de knop in de chat en het Beleidskompas. De export in Transcriptie blijft |
| Archiefvormer | `GOVCHAT_ARCHIEF_ARCHIEFVORMER` | leeg | De naam van de organisatie zoals in het DMS. Leeg: de metagegevens zeggen *Nog in te vullen door de organisatie* |
| Kenmerk van de archiefvormer | `GOVCHAT_ARCHIEF_ARCHIEFVORMER_ID` | leeg | Het TOOI-adres (`https://identifier.overheid.nl/tooi/id/...`) of het OIN |
| Selectielijst of selectiebesluit | `GOVCHAT_ARCHIEF_SELECTIELIJST` | leeg | Naam en versie, zoals vastgesteld met de archivaris |
| Categorie voor werkgegevens | `GOVCHAT_ARCHIEF_CATEGORIE` | leeg | De categorie uit die lijst voor de gegevens in GovChat-NL. Staat in de metagegevens en in elke regel van de verantwoording |

Een nieuwe bewaartermijn geldt vanaf de volgende opruimronde (standaard binnen een uur). Een kortere termijn verwijdert bij die ronde alles wat ouder is; het paneel vraagt daarom om bevestiging. De bewaartermijnen van de apps (Transcriptie, Vertaler, Anonimiseren en andere) stel je in op de pagina van die app; de termijnen van n8n alleen in `.env`.

De opruimtaak en het beheerpaneel draaien in verschillende containers. Ze delen de map `${GOVCHAT_DATA_ROOT}/archief` (in de containers `GOVCHAT_ARCHIEF_DIR`). Het paneel zet daar de keuzes uit het paneel neer (`instellingen.json`); de opruimtaak leest die bij elke ronde. Zonder keuze in het paneel gebruikt de opruimtaak zijn eigen waarden uit `.env`.

Is `instellingen.json` er wel, maar is het niet te lezen of staat er een ongeldige termijn in (bijvoorbeeld na een volle schijf of een handmatige wijziging), dan vernietigt de opruimtaak die ronde niets. Terugvallen op `.env` zou een langere termijn uit het paneel ongemerkt kunnen vervangen door een kortere, en vernietigen is niet terug te draaien. De ronde staat dan als mislukt in de verantwoording met de fout `ArchiveSettingsUnreadable`. Sla de bewaartermijnen opnieuw op in het paneel om het bestand te herstellen; de volgende ronde ruimt weer op. Het logboek van `govchat-retention` noemt de oorzaak, bijvoorbeeld `EACCES` als het bestand niet van de gebruiker van de opruimtaak is. Het paneel geeft het bestand bij elke keer schrijven de eigenaar van de archiefmap, zodat de opruimtaak (gebruiker 1000) het kan lezen terwijl het paneel als root draait.

## Verantwoording van vernietiging

De opruimtaak `govchat-retention` schrijft na elke ronde één regel in `${GOVCHAT_DATA_ROOT}/archief/vernietiging/<jaar>-<maand>.jsonl`, ook als er niets te verwijderen was. Zo is ook te zien dát er is opgeruimd. Een regel bevat:

- een kenmerk van de ronde, het begin en het einde;
- of de ronde is geslaagd, en bij een fout alleen het soort fout;
- per soort (gesprekken, uploads, prompts, afbeeldingen): de bewaartermijn, het moment tot en met wanneer is verwijderd (de grens) en het aantal;
- de selectielijst en de categorie die op dat moment waren ingesteld.

Er staan geen inhoud, titels, bestandsnamen of gebruikers in.

Op de pagina **Archief en bewaartermijnen** zie je de laatste ronde, de aantallen per maand en de rondes waarin iets is vernietigd. Is de laatste ronde langer dan drie keer de ingestelde tijd geleden, of mislukt, dan zegt de pagina dat. Download de verantwoording per jaar of per maand als CSV (voor Excel, met puntkomma's) of als JSON, en leg die vast in het DMS. Elke download komt in het [wijzigingslogboek](wijzigingslogboek.md).

De verantwoording blijft staan tot een beheerder de bestanden zelf weghaalt. Ze is klein: ongeveer een halve kilobyte per ronde, dus enkele megabytes per jaar.

Wat de verantwoording niet dekt:

- Bij een mislukte ronde tellen alleen de soorten die vóór de fout klaar waren. Wat in de mislukte stap al wel was verwijderd, staat niet in de telling; het totaal kan dan iets te laag zijn. Het logboek van `govchat-retention` noemt de fout.
- Uitvoeringen en logbestanden van n8n ruimt n8n zelf op. De apps ruimen hun eigen gegevens op; Transcriptie legt dat vast in zijn eigen `audit.log` (zie [Transcriptie](transcriptie.md)).
- Verwijderingen op verzoek van een medewerker staan in het wijzigingslogboek (zie [AVG-verzoeken](avg-verzoeken.md)).
- Back-ups, momentopnamen en wat leveranciers bewaren: zie het [bewaarbeleid](retention-policy.md).

## Bijwerken

Na het bijwerken maakt `librechat-permissions` de map `${GOVCHAT_DATA_ROOT}/archief` aan. Maak daarna `govchat-retention` en `govchat-overlay-admin` opnieuw aan. Er hoeft niets in `.env`: zonder de nieuwe variabelen gelden de standaarden. `make backup` neemt de map mee (zie [back-up en herstel](back-up-en-herstel.md)), zodat de verantwoording ook na een herstel bewaard blijft.

## Voor ontwikkelaars

- `services/admin-overlay/admin/lib/archief-mdto.js`: het pakket en de MDTO-metagegevens.
- `services/admin-overlay/admin/lib/archief-settings.js` en `archief-routes.js`: instellingen, beheerpagina en de route `/api/archief/gesprek/:id`.
- `services/admin-overlay/admin/lib/archief-vernietiging.js`: het lezen van de verantwoording.
- `scripts/govchat-retention-policy.js`: termijnen uit het paneel en het schrijven van de verantwoording.
- `overlay/src/shared/archive-export.js`: de knop in de chat en het Beleidskompas.
- Tests: `tests/admin/archief.test.js`, `tests/govchat-retention-policy.test.js` en `tests/overlay/archive-export.test.js`. De metagegevens zijn bij het bouwen gecontroleerd tegen het XSD `MDTO-XML1.0.1.xsd` van het Nationaal Archief.
