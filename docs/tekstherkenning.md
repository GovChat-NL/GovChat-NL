# Tekstherkenning in documentuploads

Een gescande PDF heeft geen tekstlaag: elke pagina is een foto. Om er tekst van te maken is tekstherkenning (OCR) nodig. Dit document beschrijft hoe GovChat-NL dat doet bij documentuploads, en hoe je een beter OCR-model via LiteLLM aansluit.

Het geldt voor alles wat de uitleesdienst (`govchat-upload-extractor`, zie [Uploads via Tika](tika-upload-processing.md)) leest:

- documenten die een gebruiker in de chat uploadt;
- uploads in de Versimpelaar en de Vertaler, en het blok "Begin met een document" op het startscherm;
- stukken bij de vergadering in Transcriptie.

Anonimiseren heeft een eigen tekstherkenning in de detectieservice; zie [Anonimiseren](anonimiseren.md). De instelling hieronder verandert daar niets aan.

## Twee methoden

| Methode | Wat er gebeurt | Wanneer kiezen |
|---|---|---|
| **Tesseract** (standaard) | Apache Tika leest de PDF en laat Tesseract (Nederlands en Engels) de gescande pagina's lezen. Alles blijft op de eigen server. | Altijd veilig. Goed genoeg voor nette, rechte scans van getypte tekst. |
| **OCR-model via LiteLLM** | Een PDF met gescande pagina's gaat via LiteLLM naar een OCR-model, bijvoorbeeld Azure Document Intelligence of Mistral OCR. Tesseract blijft de terugval. | Als gebruikers klagen over slecht herkende scans: scheve of vage kopieën, tabellen, stempels, handgeschreven aantekeningen. |

## Hoe de uitleesdienst kiest

```
PDF-upload
  │
  ├─ OCR-model ingesteld en document niet te lang?
  │     nee → Tika + Tesseract (zoals altijd)
  │     ja  → tel pagina's zonder tekstlaag
  │             ├─ één of meer → hele PDF naar het OCR-model via LiteLLM
  │             │                  ├─ gelukt → die tekst
  │             │                  └─ fout, time-out of onleesbaar → Tika + Tesseract
  │             └─ geen → Tika leest de tekstlaag
  │                         └─ tekstlaag onleesbaar → eerst het OCR-model, dan Tesseract
  ▼
tekst terug naar LibreChat of de app
```

- Een PDF met alleen digitale tekst gaat nooit naar het OCR-model. Die leest Tika zelf, en dat is sneller en gratis.
- Heeft een PDF ook maar één gescande pagina, dan gaat de hele PDF naar het OCR-model. Zo blijft de volgorde van de pagina's kloppen.
- Het OCR-model moet voor elke pagina tekst teruggeven. Ontbreekt er een pagina, of is het resultaat onleesbaar, dan leest Tesseract het document alsnog.
- Word, PowerPoint, e-mail en andere formaten lopen altijd via Tika.
- Afbeeldingen die een gebruiker in de chat meestuurt, gaan als beeld naar het taalmodel en niet door deze dienst.

## Instellen

![Het blok Tekstherkenning in documenten in GovChat Admin](img/tekstherkenning-beheer.png)

Je kunt de instellingen op twee plekken zetten. Wat je in **GovChat Admin → Assistent en modellen → Tekstherkenning in documenten** opslaat, gaat voor de omgevingsvariabele en werkt vanaf de volgende upload, zonder herstart. Met **Serverwaarden gebruiken** vervallen de keuzes uit het paneel.

| Instelling in het paneel | Omgevingsvariabele | Standaard | Toegestaan |
|---|---|---|---|
| Methode voor gescande pagina's | `DOCUMENT_OCR_PROVIDER` | `tesseract` | `tesseract` of `litellm` |
| OCR-model (naam in LiteLLM) | `DOCUMENT_OCR_MODEL` | leeg | de alias uit de LiteLLM-configuratie; leeg betekent Tesseract |
| Maximaal aantal pagina's per document voor het OCR-model | `DOCUMENT_OCR_MAX_PAGES` | `50` | 1 tot 2000; een langer document leest Tesseract |
| Wachttijd voor het OCR-model (milliseconden) | `DOCUMENT_OCR_TIMEOUT_MS` | `120000` | 5000 tot 240000; daarna leest Tesseract |

Twee waarden staan alleen in de omgeving, omdat het een adres en een sleutel zijn:

| Omgevingsvariabele | Betekenis | Leeg betekent |
|---|---|---|
| `DOCUMENT_OCR_LITELLM_URL` | adres van LiteLLM voor het OCR-model | `LITELLM_URL` |
| `DOCUMENT_OCR_LITELLM_API_KEY` | sleutel voor LiteLLM | `LITELLM_API_KEY` |

Bij een ongeldige waarde in een omgevingsvariabele starten de uitleesdienst en het beheerpaneel niet; het logboek noemt de variabele. Het paneel bewaart zijn keuze in `private/document-ocr.json` in de datamap en zet een kopie voor de uitleesdienst in `${GOVCHAT_DATA_ROOT}/overlay/document-ocr/`. De uitleesdienst leest die map alleen. Is dat bestand beschadigd, dan gebruikt de uitleesdienst Tesseract: een fout stuurt nooit een document naar buiten.

### Het OCR-model in LiteLLM

LiteLLM heeft een eigen endpoint voor OCR (`/v1/ocr`). Voeg het model toe aan je LiteLLM-configuratie met `mode: ocr`. Voor Azure Document Intelligence ziet dat er zo uit (de waarden komen uit de omgeving van LiteLLM, niet uit deze repository):

```yaml
model_list:
  - model_name: ocr-documenten
    litellm_params:
      model: azure_ai/doc-intelligence/prebuilt-read
      api_base: os.environ/AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT
      api_key: os.environ/AZURE_DOCUMENT_INTELLIGENCE_API_KEY
    model_info:
      mode: ocr
```

Vul daarna `ocr-documenten` in als OCR-model en kies **OCR-model via LiteLLM**. Zie de documentatie van LiteLLM over [OCR](https://docs.litellm.ai/docs/ocr) en [Azure Document Intelligence](https://docs.litellm.ai/docs/providers/azure_document_intelligence) voor andere aanbieders en de versie van LiteLLM die je nodig hebt.

Welk model kies je?

- **Azure Document Intelligence, `prebuilt-read`**: leest tekst, ook slechte scans en handschrift. Goedkoopst van Azure: in december 2026 ongeveer $1,50 per 1.000 pagina's. Te kiezen in een EU-regio, bijvoorbeeld West-Europa.
- **Azure Document Intelligence, `prebuilt-layout`**: geeft ook tabellen en kopjes als Markdown terug. Duurder: ongeveer $10 per 1.000 pagina's.
- **Mistral OCR**: geeft Markdown met tabellen terug en is in dezelfde prijsklasse als `prebuilt-read`. Ook te gebruiken via Azure AI Foundry.

### Kwaliteit vergelijken

Openbare benchmarks vergelijken hoe goed modellen documenten lezen:

- [OmniDocBench](https://github.com/opendatalab/OmniDocBench): de meest gebruikte benchmark voor het lezen van documenten, met tekst, tabellen, formules en leesvolgorde. Scores per model staan onder meer op [llm-stats](https://llm-stats.com/benchmarks/omnidocbench).
- [IDP Leaderboard](https://benchmarking.nanonets.com/): zet OCR- en visionmodellen naast elkaar op meerdere benchmarks, waaronder OmniDocBench en olmOCR-Bench.
- [olmOCR-Bench](https://github.com/allenai/olmocr): gericht op lastige PDF's, zoals oude scans, kleine letters en tabellen.

Geen van deze benchmarks test op Nederlandse overheidsdocumenten. Maak daarom voor je keuze een kleine eigen testset: tien tot twintig scans die typisch zijn voor je organisatie, zonder persoonsgegevens of geanonimiseerd. Upload ze met Tesseract en met het OCR-model, en vergelijk de uitgelezen tekst.

Controleer de actuele prijzen bij de aanbieder. Met het maximaal aantal pagina's per document en een budget op de LiteLLM-sleutel houd je de kosten in de hand.

## Privacy

Met een OCR-model via LiteLLM verlaat een document met gescande pagina's de eigen server. Daarom staat het standaard uit, en vraagt het paneel om een bevestiging.

- Kies een aanbieder en regio in de EU, met een verwerkersovereenkomst, zonder bewaren en zonder gebruik voor training.
- Werk de [DPIA](compliance/dpia.md) bij voordat je het aanzet.
- De uitleesdienst logt alleen of de aanroep lukte en een vaste foutcode, nooit de bestandsnaam, de tekst, het model of de sleutel. Op `/health` staan alleen de methode en tellers.
- LiteLLM registreert de aanroep zoals elke modelaanroep. Controleer of je LiteLLM-logging de inhoud van verzoeken bewaart.

## Controleren of het werkt

1. Upload in de chat een scan zonder echte gegevens.
2. Bekijk de status van de uitleesdienst:

   ```sh
   docker compose exec document-extractor python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/health').read().decode())"
   ```

   Onder `ocr` staat `"method": "cloud"` en tellen `cloud_ocr_attempts` en `cloud_ocr_successes` op. Telt `cloud_ocr_fallbacks` op, dan las Tesseract het document; in het logboek staat dan de reden (`http_401`, `timeout`, `page_count_mismatch` en dergelijke).

## Grenzen

- De tijd van het OCR-model telt mee in de totale tijd van 270 seconden per document. De uitleesdienst houdt minstens 60 seconden over voor Tesseract.
- Er is één document tegelijk in verwerking, zoals altijd bij deze dienst. Een trage aanbieder laat andere uploads dus wachten.
- OCR blijft herkenning, geen exacte overschrijving. Ook een goed model maakt fouten bij handschrift en vage kopieën.
