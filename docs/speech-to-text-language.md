# Standaardtaal voor spraak-naar-tekst

Met de microfoonknop in het invoerveld van de chat kunnen gebruikers een prompt inspreken.
GovChat-NL zet de taal daarvan standaard op **Nederlands** (`nl-NL`). Zonder deze instelling
gebruikt LibreChat de taal van de browser, of laat het de transcriptiedienst de taal raden.
Dat leverde bij Nederlandse gebruikers met een Engelstalige browser of besturingssysteem
regelmatig Engelse of half vertaalde tekst op.

## Wat de instelling doet

- De taal is een **standaard**. Heeft een gebruiker in **Instellingen → Spraak → Taal** zelf al een
  taal gekozen, dan blijft die keuze gelden. Die keuze staat in de browser van de gebruiker.
- De instelling werkt voor beide spraakengines in LibreChat: de spraakherkenning van de browser
  en een externe transcriptiedienst (bijvoorbeeld Whisper via LiteLLM). Een externe dienst krijgt
  alleen de taalcode (`nl`).
- Staat spraak-naar-tekst uit in de configuratie, bijvoorbeeld in de minimalistische chatinterface,
  dan blijft het uit. De instelling zet spraak-naar-tekst niet aan.
- De live transcriptie-app (notulen) heeft een eigen taalinstelling en valt hier niet onder.

## Instellen

Voorrang: instelling in het adminpaneel → `GOVCHAT_STT_DEFAULT_LANGUAGE` → Nederlands.

| Waarde | Betekenis |
|---|---|
| leeg | Nederlands (`nl-NL`) |
| taalcode, zoals `nl-NL`, `en-GB` of `de` | Deze taal is de standaard |
| `auto` | Geen standaard: de browser of de transcriptiedienst kiest, zoals LibreChat zonder configuratie doet |

**Omgevingsvariabele.** Zet `GOVCHAT_STT_DEFAULT_LANGUAGE` in `.env`. Compose geeft de waarde door aan
`librechat` en `govchat-overlay-admin`. Na een wijziging hercreëer je die twee containers.
Een ongeldige waarde (bijvoorbeeld `Nederlands`) wordt niet stil vervangen door Nederlands: het adminpaneel
meldt een fout en LibreChat schrijft een foutmelding in het log en past dan geen standaardtaal toe.
De chat zelf blijft werken.

**Adminpaneel.** In **GovChat Admin → Dashboard → Spraak-naar-tekst** kies je de standaardtaal en klik je
op **Opslaan**. **Terug naar standaard** verwijdert de keuze uit het adminpaneel; dan geldt weer de
omgevingsvariabele of Nederlands. De statusregel laat zien welke taal actief is en waar die vandaan komt.
Een wijziging geldt vanaf het volgende configuratieverzoek: gebruikers zien hem na het herladen van de
chatpagina. Er is geen herstart van LibreChat nodig.

Het adminpaneel biedt Nederlands, Engels (VK en VS), Duits, Frans en `auto`. Een andere taalcode zet je
via de omgevingsvariabele.

## Techniek

- Het adminpaneel bewaart de keuze privé in `overlay/data/private/speech-language.json` en publiceert
  alleen taal, bron en versie naar `overlay/publish/speech-language.json`.
- LibreChat leest dat bestand bij elk configuratieverzoek via
  [`scripts/librechat-speech-language.js`](../scripts/librechat-speech-language.js) en vult
  `speech.speechTab.speechToText.languageSTT` in een kopie van de configuratie. De gedeelde cache van
  LibreChat wordt niet aangepast.
- Draait het adminpaneel niet, dan gebruikt LibreChat de omgevingsvariabele of Nederlands.
- Een eventuele `languageSTT` in `librechat.yaml` wordt door deze instelling overschreven. Gebruik `auto`
  als je die waarde uit `librechat.yaml` wilt laten gelden.
- De integratie gebruikt dezelfde laadhaak als de [chatweergavenaam](orchestrator-display-name.md).
  Controleer bij een LibreChat-upgrade of `api/server/services/Config/app.js` nog `getAppConfig` exporteert
  en of `/api/files/speech/config/get` nog `speech.speechTab` uitleest.

## Tests

[`tests/speech-language.test.js`](../tests/speech-language.test.js) controleert voorrang en reset,
validatie, het publieke bestand, de adminroutes (sessie, cross-site-bescherming, alleen `language`) en
dat een opgeslagen keuze bij het volgende configuratieverzoek effect heeft zonder herstart.
