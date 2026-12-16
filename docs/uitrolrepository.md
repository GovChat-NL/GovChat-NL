# De uitrolrepository

Een organisatie rolt GovChat-NL uit vanuit een eigen, kleine repository: de uitrolrepository. Daarin staat welke versie van GovChat-NL draait, welke functionaliteiten aan staan en met welke instellingen. Een wijziging gaat via een pull request, zodat altijd na te gaan is wat er draait, sinds wanneer en wie het heeft goedgekeurd. Waarom we zo werken, staat in [hoe het werkt](hoe-het-werkt.md).

Een voorbeeld om over te nemen staat in [`docs/voorbeelden/uitrolrepository/`](voorbeelden/uitrolrepository/README.md).

## Wat erin staat, en wat niet

| In de uitrolrepository | Op de server, in `.env` | In GovChat Admin |
|---|---|---|
| De versie van GovChat-NL (een releasetag) | Wachtwoorden, tokens en sleutels | Teksten, apps, mededelingen, de handleiding |
| Welke functionaliteiten aan staan | Adressen van taalmodellen en diensten | Keuzes die de functioneel beheerder dagelijks aanpast |
| Instellingen zonder geheimen | Hostnamen, poorten, datamap | |
| De serverspecifieke overlay `docker-compose.local.yml` | | |
| Het besluit van de toetsen | | |

Een instelling die in de uitrolrepository staat, komt in `.env` op de server terecht. Een waarde die een beheerder in GovChat Admin heeft opgeslagen, gaat daar nog steeds voor. Zet een instelling die je via de uitrolrepository beheert dus niet ook in het paneel, of gebruik in het paneel de knop om terug te gaan naar de serverinstellingen.

De uitrolrepository is besloten. Zet er toch geen geheimen in: wie de repository kan lezen, hoeft niet bij de sleutels van de server te kunnen. Het script `toepassen.py` uit het voorbeeld weigert een instelling waarvan de naam op een geheim wijst.

## Wie wat goedkeurt

Leg in `.github/CODEOWNERS` vast wie een wijziging moet goedkeuren, en zet in GitHub de regel *Require review from Code Owners* op de hoofdbranch:

- een wijziging in `instellingen.env` keurt de functioneel beheerder goed;
- een nieuwe versie in `govchat-versie` keuren de functioneel én de technisch beheerder goed, want die raakt het systeem;
- een wijziging in `docker-compose.local.yml` of het script keurt de technisch beheerder goed.

Zo vraagt een wijziging die het systeem raakt vanzelf om goedkeuring van de technisch beheerder, en een wijziging die dat niet doet niet.

## Toepassen op de server

Na de merge past de technisch beheerder de wijziging toe. Met het voorbeeldscript:

```sh
python3 toepassen.py /opt/govchat-nl              # laat zien wat er verandert
python3 toepassen.py /opt/govchat-nl --uitvoeren
```

Het script controleert de instellingen, zet de checkout van GovChat-NL op de versie uit `govchat-versie`, werkt `.env` bij met de regels uit `instellingen.env` (de geheimen blijven staan) en kopieert de overlay. Het start geen containers. Maak vooraf een back-up en volg daarna [bijwerken](bijwerken.md) vanaf stap 4.

## Test en productie

Heeft de organisatie een testomgeving, rol dan dezelfde commit van de uitrolrepository eerst op test uit en pas na de test op productie. Alleen `.env` verschilt per omgeving. Of de instellingen in GovChat Admin op beide gelijk zijn, controleer je met [instellingen vergelijken](instellingen-vergelijken.md).

## Kubernetes

De werkwijze is dezelfde. In plaats van `instellingen.env` en `toepassen.py` staan de instellingen in de waarden van je manifesten of Helm-chart, de geheimen in Kubernetes-secrets, en past een pijplijn of GitOps-hulpmiddel de wijziging toe na de merge. GovChat-NL levert nog geen Helm-chart.

## Wat nog niet kan

- Er is één versienummer voor heel GovChat-NL. Losse versies per functionaliteit komen met de pakketten (zie [hoe het werkt](hoe-het-werkt.md#versies-en-wanneer-je-opnieuw-toetst)).
- Instellingen uit GovChat Admin staan niet in de uitrolrepository. Vergelijk ze tussen servers met [instellingen vergelijken](instellingen-vergelijken.md); overzetten gaat nog met de hand.
