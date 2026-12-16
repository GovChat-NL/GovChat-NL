# Migraties

Elke wijziging die bij het bijwerken van een server een handeling vraagt, levert hier een script. Zo hoeft een beheerder geen stappen uit `UPGRADE.md` over te typen, en gebeurt het op de ontwikkelserver en op productie op precies dezelfde manier.

Uitleg voor beheerders en de volledige afspraken staan in [docs/migraties.md](../docs/migraties.md). Kort:

- Naam: `JJJJMMDD-onderwerp.sh`, kleine letters en streepjes. De volgorde is de volgorde van de naam.
- Kop met drie regels:

  ```sh
  # omschrijving: Eén zin over wat de migratie doet.
  # fase: voor-start      (of: na-start)
  # terug: ja             (of: nee)
  ```

- `script --check` wijzigt niets en eindigt met 0 als de migratie al gedaan is of niet nodig is, met 1 als hij nog moet, en met een andere code bij een fout.
- `script` zonder argument voert de migratie uit. Twee keer draaien moet hetzelfde resultaat geven als één keer.
- Het script toont nooit geheimen of inhoud, en maakt een reservekopie van wat het wijzigt.
