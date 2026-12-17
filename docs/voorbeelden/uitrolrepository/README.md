# Uitrolrepository van Gemeente Voorbeeldstad

Dit is een voorbeeld. Kopieer deze map naar een eigen, besloten repository van je organisatie en vervang de verzonnen namen.

Deze repository zegt welke versie van [GovChat-NL](https://github.com/GovChat-NL/GovChat-NL) bij ons draait, welke functionaliteiten aan staan en met welke instellingen. Er staat geen code in, en geen wachtwoorden, sleutels of interne adressen: die staan in `.env` op de server.

| Bestand | Wat erin staat | Wie keurt een wijziging goed |
|---|---|---|
| `govchat-versie` | De releasetag van GovChat-NL, bijvoorbeeld `v2026.10.0` | Functioneel en technisch beheerder |
| `instellingen.env` | Welke functionaliteiten aan staan, en andere keuzes zonder geheimen | Functioneel beheerder |
| `docker-compose.local.yml` | Wat per server verschilt en niet via een variabele kan | Technisch beheerder |
| `toetsen/` | Het besluit van FG, CISO en AI-officer per functionaliteit en versie | Functioneel beheerder |
| `toepassen.py` | Het script dat dit op de server toepast | Technisch beheerder |
| `.github/CODEOWNERS` | Wie wat moet goedkeuren | Technisch beheerder |

## Een wijziging

1. Iemand opent een pull request: een nieuwe versie in `govchat-versie`, of een functionaliteit aan of uit in `instellingen.env`.
2. De functioneel beheerder regelt de toetsen en legt het besluit vast in `toetsen/`.
3. Raakt de wijziging het systeem, dan keurt de technisch beheerder mee goed. `CODEOWNERS` vraagt daar vanzelf om.
4. Na goedkeuring en merge past de technisch beheerder het toe op de server:

   ```sh
   python3 toepassen.py /opt/govchat-nl              # laat zien wat er verandert
   python3 toepassen.py /opt/govchat-nl --uitvoeren
   ```

   Daarna volgt hij [bijwerken](https://github.com/GovChat-NL/GovChat-NL/blob/main/docs/bijwerken.md) vanaf stap 4.

De uitleg van deze werkwijze staat in [hoe het werkt](https://github.com/GovChat-NL/GovChat-NL/blob/main/docs/hoe-het-werkt.md) en [de uitrolrepository](https://github.com/GovChat-NL/GovChat-NL/blob/main/docs/uitrolrepository.md).
