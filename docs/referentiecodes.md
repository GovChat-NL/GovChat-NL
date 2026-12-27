# Referentiecodes bij foutmeldingen

Een gebruiker meldt bij de helpdesk: *de Vertaler gaf een fout om half drie*. Met alleen een tijdstip is in de logs van meerdere diensten niet terug te vinden welk verzoek het was. Daarom krijgt elke foutmelding in de chat en in de apps een **referentiecode**: tien tekens, bijvoorbeeld `3f9a1c07be`. De gebruiker noemt die code, en de helpdesk zoekt hem op in GovChat Admin.

## Wat de gebruiker ziet

Onder een foutmelding staat bijvoorbeeld:

> Het taalmodel was niet bereikbaar. Je tekst is niet verloren: probeer het over een paar minuten opnieuw. Referentiecode: 3f9a1c07be. Noem deze code bij een melding.

De code verschijnt bij:

- een fout in de chat (het rode blok onder een antwoord);
- een fout van de server in de Vertaler, de Versimpelaar, Anonimiseren en Transcriptie, en bij een vertaling, vereenvoudiging of analyse die op de achtergrond mislukte;
- een fout bij het starten of ontvangen van een antwoord in het Beleidskompas.

Bij een fout in de invoer (bestand te groot, verkeerd bestandstype), een verlopen sessie of *te veel verzoeken* staat er geen code: die kan de gebruiker zelf oplossen. De handleiding voor gebruikers vraagt om de code mee te sturen bij een melding.

## Opzoeken in GovChat Admin

Open **Inzicht → Foutmeldingen** en vul de code in. Hoofdletters, spaties en streepjes mogen. Je ziet:

- wanneer de fout optrad;
- in welk onderdeel (chat, Vertaler, Versimpelaar, Anonimiseren, Transcriptie, Beleidskompas);
- welk verzoek het was, met de status en de foutcode van de server (bijvoorbeeld `503 · MODEL_UNAVAILABLE`), en hoe lang het duurde.

Daaronder staat **Fouten per soort**: hoeveel fouten er waren per foutcode, over de laatste 24 uur, 7 of 30 dagen. Per soort zie je een korte uitleg, in welke onderdelen de fout optrad, het verloop per dag en wanneer hij het laatst voorkwam. Een fout zonder foutcode staat bij zijn HTTP-status, bijvoorbeeld *HTTP 502*. Klik op een soort om onder *Laatste fouten* alleen die fouten te zien; met **Alle fouten tonen** zie je weer alles. Vanaf het [dashboard](dashboard.md) kom je hier ook terecht door op een soort te klikken; dan zie je direct alleen die fouten.

![Het blok Fouten per soort met het aantal fouten per foutcode, de onderdelen en het verloop per dag](img/fouten-per-soort.png)

Onder de zoekvelden staan de laatste fouten. Klik op een code om hem op te zoeken.

Het aantal fouten per soort staat ook als blok op het [dashboard](dashboard.md) en in het maandrapport.

GovChat Admin legt vast:

- fouten van zijn eigen diensten (de apps, de hulpmiddelen van de assistent) met status 500 of hoger;
- taken die op de achtergrond mislukten;
- fouten die de chat en het Beleidskompas aan de gebruiker toonden. De browser meldt dan alleen de code, het onderdeel en de HTTP-status.

## Verder zoeken in de logregels

Ontstond de fout in een andere dienst, bijvoorbeeld in LibreChat, de bridge, n8n of LiteLLM, dan staat in GovChat Admin alleen dát de chat een fout toonde. De technisch beheerder zoekt dan verder op de server:

```sh
make referentie CODE=3f9a1c07be
```

De opdracht leest alleen. Hij zoekt de code op in de logregels van de proxy en GovChat Admin, bepaalt daaruit wanneer het verzoek begon en eindigde, en toont van LibreChat, de bridge, n8n, LiteLLM en GovChat Admin de waarschuwingen en fouten uit dat tijdvak. Standaard kijkt hij een week terug; met `--sinds 720h` kun je verder terug, zolang Docker de logregels nog bewaart.

Die andere diensten kennen de code zelf niet: LibreChat geeft hem niet door aan de bridge en n8n. Het tijdvak is daarom de koppeling. Bij een drukke server kunnen er regels van andere verzoeken tussen staan.

Gebruik je een centrale logopslag, zoek dan op `ref=3f9a1c07be` (proxy) of `[ref 3f9a1c07be]` (GovChat Admin).

## Wat er wel en niet wordt bewaard

Voor het verwerkingsregister:

- **De code zelf** is willekeurig. Hij bevat geen gegevens over de gebruiker, het gesprek of het tijdstip.
- **Het foutregister in GovChat Admin** (`overlay/data/private/error-references.jsonl`) bewaart per fout: tijdstip, code, onderdeel, methode, route, status, foutcode en duur. In de route worden id's en bestandsnamen vervangen door `:id`. Er staat geen gespreksinhoud, geen gebruikers-id, naam, e-mailadres of IP-adres in. Na de bewaartermijn (standaard 14 dagen) verdwijnen de regels.
- **De toegangslog van de proxy** bevat het IP-adres, tijdstip, methode, pad zonder querystring, status, grootte, duur en de code. De querystring, de verwijzer en de browsergegevens staan er niet meer in.
- **`make referentie`** laat regels weg die gespreksinhoud kunnen bevatten (velden zoals `content`, `messages` of `prompt`), maakt e-mailadressen en tokens onleesbaar en kort elke regel in. Behandel de uitvoer toch als vertrouwelijk.

## Instellingen

Beide instellingen staan in **Foutmeldingen → Instellingen**. Wat je daar opslaat, gaat voor de waarde in `.env` en werkt zonder herstart.

| Omgevingsvariabele | Standaard | Wat het doet |
| --- | --- | --- |
| `GOVCHAT_ERROR_REFERENCE_ENABLED` | `true` | Gebruikers zien de code bij een foutmelding. Uit: de code staat alleen nog in de logregels en het register. |
| `GOVCHAT_ERROR_REFERENCE_RETENTION_DAYS` | `14` | Hoe lang GovChat Admin een fout met zijn code bewaart (1 tot en met 90 dagen). |

## Hoe het werkt

- De proxy (nginx) maakt de code uit zijn eigen `$request_id`. Een `X-Request-Id` die de browser meestuurt, wordt genegeerd.
- De proxy stuurt de code als `X-Request-Id` naar LibreChat en GovChat Admin, en terug naar de browser.
- GovChat Admin neemt de code over, zet hem voor elke logregel die tijdens het verzoek ontstaat (`[ref 3f9a1c07be] …`) en schrijft bij een fout één samenvattende regel.
- De apps lezen de code uit de header. In de chat onthoudt een klein script de code van het laatste chatverzoek en zet hem onder een foutblok dat kort daarna verschijnt. Foutblokken uit eerdere gesprekken krijgen geen code.
- Of de code getoond wordt, staat in `/govchat-overlay/error-reference.json`. Dat bestand bevat alleen `enabled`.
