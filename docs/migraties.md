# Migraties bij het bijwerken

Sommige versies van GovChat-NL vragen bij het bijwerken een handeling: een nieuwe variabele in `.env` die een waarde moet krijgen, of gegevens die een andere vorm krijgen. Vroeger stonden die stappen als tekst in `UPGRADE.md`, en moest een beheerder ze op elke server met de hand uitvoeren, in de goede volgorde. Dat ging soms mis: een stap werd vergeten, of de ontwikkelserver en productie kregen niet precies hetzelfde.

Daarom komt elke handeling als **migratie**: een klein script in de map `migraties/`. Het script weet zelf of het al gedaan is, en je kunt het veilig vaker draaien.

## Gebruiken

Zien wat er nog moet gebeuren, zonder iets te wijzigen:

```sh
make migraties-controleren
```

Uitvoeren, in de volgorde van [Bijwerken](bijwerken.md):

```sh
make migraties FASE=voor-start   # na het ophalen van de code, vóór docker compose up -d
make migraties FASE=na-start     # nadat de containers draaien en de workflows geladen zijn
```

Zonder `FASE` draaien alle openstaande migraties. Met `python3 scripts/migraties.py lijst` zie je per migratie de fase, of hij terug kan, of hij al gedaan is, en wat hij doet.

De migraties draaien op volgorde van hun naam. Een migratie die al gedaan is, wordt overgeslagen. Mislukt er een, of is hij na het uitvoeren nog steeds niet gedaan, dan stopt het draaien direct en volgen er geen andere. Lees dan de melding, los het op en draai opnieuw.

De migraties onthouden zelf niets. Of een migratie gedaan is, bepaalt het script steeds opnieuw aan de hand van de server. Zo werkt het ook als je een back-up hebt teruggezet.

## Leesrechten van de repository

De migratie `20261216-leesrechten-repository` doet bij elke update mee. Een server met een strenge `umask` maakt bij `git pull` nieuwe bestanden die alleen de eigenaar kan lezen, terwijl de containers ze als een andere gebruiker lezen. De migratie ziet dat en geeft de bestanden die git volgt leesrechten voor iedereen, en de mappen waarin ze staan zoekrechten. Ze haalt nooit rechten weg en raakt `.env` en andere bestanden die git niet volgt niet aan. De oude rechten staan daarna in `.leesrechten-voor.<tijd>.txt`. Je kunt de controle ook los draaien met `python3 scripts/leesrechten.py --check`.

## Terugdraaien

Elke migratie zegt in zijn kop of hij terug kan (`terug: ja` of `terug: nee`) en, als dat kan, hoe. Een migratie die `.env` wijzigt, maakt vooraf een reservekopie naast het bestand. Een migratie met `terug: nee` (bijvoorbeeld een omzetting van data) kan alleen worden teruggedraaid met een back-up van vóór de update. Maak die back-up dus altijd eerst, zoals [Bijwerken](bijwerken.md) beschrijft.

## Een migratie schrijven

Voor ontwikkelaars: vraagt je wijziging een handeling bij het bijwerken, lever dan in dezelfde pull request een migratie mee.

1. Maak `migraties/JJJJMMDD-onderwerp.sh`, met de datum van vandaag en een korte naam in kleine letters met streepjes. Maak het bestand uitvoerbaar.
2. Begin met deze kop:

   ```sh
   #!/usr/bin/env bash
   # omschrijving: Eén zin over wat de migratie doet.
   # fase: voor-start
   # terug: ja
   ```

   - `voor-start`: de migratie heeft geen draaiende containers nodig, zoals een wijziging in `.env`.
   - `na-start`: de migratie heeft een draaiende stack nodig, zoals een omzetting in een database.
3. Ondersteun `--check`: wijzig niets, en eindig met `0` als de migratie al gedaan is of niet nodig is, met `1` als hij nog moet, en met een andere code bij een fout (bijvoorbeeld als `.env` ontbreekt).
4. Zonder argument voert het script de migratie uit. Twee keer draaien moet hetzelfde resultaat geven als één keer.
5. Het script draait in de map van de repository (`GOVCHAT_REPO_ROOT`), toont nooit geheimen, tokens of inhoud, en maakt een reservekopie van wat het wijzigt.
6. Voeg een test toe die laat zien dat `--check` voor en na het uitvoeren het juiste zegt.
7. Beschrijf in `UPGRADE.md` in gewone zinnen wat er verandert. Geen commando's om over te typen: die staan in de migratie.

Een voorbeeld is [`migraties/20261210-eigen-token-per-functie.sh`](../migraties/20261210-eigen-token-per-functie.sh). Die roept het bestaande script `scripts/migrate-function-tokens.sh` aan.

## Instellen in het beheerpaneel

Migraties draaien bij het bijwerken van de server, vóór en buiten het beheerpaneel. Er zijn geen instellingen voor.
