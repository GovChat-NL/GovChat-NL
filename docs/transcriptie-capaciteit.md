# Transcriptie: capaciteit en voorstel voor de Provincie Limburg

Gemeten op 10 december 2026 vanaf de lokale ontwikkelomgeving tegen de huidige spraakserver: whisper-turbo (faster-whisper large-v3-turbo) op Azure Container Apps, scale-to-zero. Er is niets aan Azure veranderd.

## Meting

**Opzet:** het testscript `scripts/transcriptie-load-stt.js` (draait in de admin-container) bootst N gelijktijdige live vergaderingen na:

- elke vergadering stuurt elke 20 seconden een fragment van 20 seconden echte Nederlandse vergaderspraak;
- de belasting wordt stap voor stap opgevoerd, steeds 2 minuten per stap;
- het script stopt zodra de 95e percentiel boven 60 seconden komt.

| Gelijktijdige vergaderingen | Fragmenten | Fouten | Wachttijd p50 | p95 | Realtime-factor |
|---|---|---|---|---|---|
| koude start (eerste verzoek) | 1 | 0 | ca. 65 s | | |
| warm, 1 verzoek | 1 | 0 | 12 s | | |
| 1 | 6 | 0 | 11,9 s | 12,5 s | 0,62 |
| 2 | 13 | 0 | 49,7 s | 67,0 s | 3,35 (loopt achter) |

De realtime-factor is de verwerkingstijd gedeeld door de duur van de audio. Een factor onder 1 betekent dat de server de opname bijhoudt.

**Conclusie:** de huidige inrichting houdt precies **één** live vergadering bij. Bij twee tegelijk gaan er geen fragmenten verloren: de app zet ze in een wachtrij en probeert opnieuw. Maar de tekst loopt steeds verder achter, en na afloop duurt het minuten voordat alles is uitgeschreven.

Er zijn twee oorzaken:

1. **Rekenkracht.** Eén replica doet ongeveer 12 seconden over een fragment van 20 seconden. Dat wijst op verwerking op CPU. Verzoeken worden kennelijk na elkaar afgehandeld.
2. **Schalen gebeurt niet.** De HTTP-schaalregel van Container Apps voegt pas een replica toe boven `concurrentRequests` (standaard 10). Twee of drie gelijktijdige verzoeken leiden dus nooit tot een extra replica.

Ook de app zelf begrenst het aantal verzoeken: `TRANSCRIPTIE_STT_CONCURRENCY` staat op 3 per admin-container. Die waarde moet omhoog als de spraakserver meer aankan.

Een upload van 2 uur kost bij deze snelheid ongeveer 2 × 0,62 = **75 minuten**. Zolang die loopt, deelt hij de capaciteit met live opnames.

## Verwacht gebruik bij de Provincie Limburg (aanname)

Dit zijn aannames om mee te rekenen, geen gemeten cijfers. Pas ze aan op basis van een pilot.

- Ongeveer 1.100 medewerkers. In het eerste jaar gebruikt 15 tot 25 procent de app minstens eens per maand.
- Een gemiddelde opname duurt 45 tot 60 minuten.
- Piekmomenten zijn dinsdag- en donderdagochtend tussen 9 en 12 uur.
- Verwachte piek: **8 tot 15 gelijktijdige live opnames**, plus enkele uploads.
- Rond Statenvergaderingen en grote overleggen kunnen er uploads van 2 tot 4 uur bij komen.

## Voorstel

| | Pilot (eerste 3 maanden) | Productie |
|---|---|---|
| Doel | 3 tot 5 vergaderingen tegelijk | 15 tegelijk, uploads zonder merkbare vertraging |
| Spraakserver | CPU-replica's, `concurrentRequests: 1`, `maxReplicas: 6` | Serverloze GPU (T4) met 1 tot 3 replica's, of CPU met `maxReplicas` 15 tot 20 |
| Warm of koud | `minReplicas: 1` op werkdagen 7–19 uur, daarbuiten 0 | idem; buiten kantoortijd scale-to-zero |
| App | `TRANSCRIPTIE_STT_CONCURRENCY=6` | `TRANSCRIPTIE_STT_CONCURRENCY=16` |

Een GPU verdient zich hier waarschijnlijk terug. faster-whisper large-v3-turbo is op een T4 vele malen sneller dan realtime. Eén GPU-replica kan daardoor waarschijnlijk meerdere vergaderingen tegelijk aan, en een upload van 2 uur duurt minuten in plaats van ruim een uur. Meet dit met hetzelfde script voordat je kiest.

### Warm houden of scale-to-zero

- **Scale-to-zero** kost buiten gebruik niets. De eerste gebruiker wacht ruim een minuut op de eerste tekst. De app vangt dat op: ze warmt de server op zodra iemand de app opent en meldt dat het even duurt. Er gaat niets verloren.
- **Eén warme replica tijdens kantooruren** voorkomt die wachttijd voor bijna iedereen. Dat is aan te raden zodra er dagelijks gebruik is. De meerkosten zijn beperkt; zie de kosten hieronder.

### Kosten (indicatief)

Container Apps (consumptieplan) rekent per seconde voor toegewezen vCPU en geheugen. Er geldt een maandelijkse gratis bundel, en een idle replica kost minder dan een actieve. Een prijs voor serverloze GPU (T4 of A100) staat op de prijspagina per regio. De onderstaande bedragen zijn een orde van grootte voor Sweden Central. Controleer ze in de Azure-prijscalculator of de Retail Prices API voordat je ze in een begroting zet.

| Scenario | Ruwe schatting per maand |
|---|---|
| Huidig: CPU, scale-to-zero, alleen pilotgebruik | enkele tientjes |
| 1 warme CPU-replica (4 vCPU, 8 GiB) op werkdagen 7–19 uur | ca. € 70 tot € 100 |
| Piek met 15 CPU-replica's, 3 uur per werkdag | ca. € 250 tot € 400 extra |
| 1 T4-GPU-replica op werkdagen 7–19 uur | prijs opvragen; naar verwachting enkele honderden euro's |

De taalmodelkosten voor notulen en actielijsten lopen via Azure AI Foundry, per token. Een uur vergadering is ongeveer 10.000 woorden. Notulen, actielijst en titel samen kosten dan grofweg enkele tienden van centen tot enkele centen per vergadering, afhankelijk van het model.

## Vervolgstappen

Deze stappen voert de beheerder van de Azure-omgeving uit. Claude past niets aan in Azure.

1. Zet in de schaalregel van de spraakserver `concurrentRequests` op 1 en `maxReplicas` op minimaal 6.
2. Kies voor de pilot `minReplicas: 1` tijdens kantooruren, bijvoorbeeld met twee revisies of een geplande taak.
3. Meet opnieuw met `scripts/transcriptie-load-stt.js` (stappen 1, 2, 4, 8 en 12). Herhaal de meting met een T4-profiel als dat beschikbaar is.
4. Zet `TRANSCRIPTIE_STT_CONCURRENCY` gelijk aan het aantal verzoeken dat de spraakserver tegelijk aankan.
