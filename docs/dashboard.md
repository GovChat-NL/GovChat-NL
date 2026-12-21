# Dashboard en maandrapport

De pagina **Dashboard** in GovChat Admin staat in het menu direct onder *Overzicht*. Je ziet er in één keer de cijfers die je het vaakst nodig hebt over beveiliging, gebruik en kosten. Je kiest zelf welke blokken je ziet, in welke volgorde en hoe groot. Vanaf het dashboard, of via **Maandrapport** in het menu, open je ook het maandrapport, dat je opslaat als PDF.

Het dashboard toont alleen wat de pagina's [Beveiliging](beveiliging.md), [Signalering](signalering.md), [Gebruik](inzicht-gebruik.md) en [Waardering](inzicht-waardering.md) ook tonen. Het zijn dus aantallen, zonder gespreksinhoud en zonder namen van gebruikers van de chat. Een blok met gegevens die niet zijn gekoppeld (bijvoorbeeld kosten zonder `GOVCHAT_USAGE_LITELLM_KEY`) zegt dat, en de rest van het dashboard werkt gewoon. Alleen volledige beheerders zien de pagina (zie [beheerders en rollen](beheerders-en-rollen.md)).

![Het dashboard met de voorinstelling Overzicht: wat aandacht vraagt, bereik, kosten en budget](img/dashboard.png)

## Blokken

| Onderwerp | Blok | Wat het toont | Details op |
|---|---|---|---|
| Algemeen | Wat vraagt aandacht | Signalen, controles en sleutels die niet in orde zijn, het ernstigste eerst | Signalering, Beveiliging |
| Algemeen | Kerncijfers | Tegels met fouten, het deel geslaagde aanroepen van hulpmiddelen, het aantal aanroepen, taken in de apps, mislukte aanmeldingen en kosten, elk met het verloop per dag | Signalering |
| Algemeen | Signalen | Alle signalen met hun uitkomst | Signalering |
| Algemeen | Fouten per soort | Fouten per foutcode in 7 dagen, de meest voorkomende eerst, en het aantal per dag | Foutmeldingen |
| Cybersecurity | Mogelijke aanvallen | Patronen die op een aanval kunnen wijzen, zoals wachtwoord raden of een onmogelijke reis, met uitleg en advies (zie [Beveiliging](beveiliging.md#mogelijke-aanvallen)) | Beveiliging |
| Cybersecurity | Aanmeldingen op het beheerpaneel | Gelukt en mislukt per dag, week en maand, mislukte pogingen per uur | Beveiliging |
| Cybersecurity | Adressen met mislukte pogingen | De adressen met de meeste mislukte aanmeldingen in 7 dagen, met de plaats | Beveiliging |
| Cybersecurity | Waar verbindingen vandaan komen | Een draaiende wereldbol met per plaats een punt en een lijn naar Nederland, per laag aan of uit te zetten, en de plaatsen met de meeste verbindingen (alleen als de kaart aan staat) | Beveiliging |
| Cybersecurity | Controle van de instellingen | De uitkomst van de beveiligingscontrole | Beveiliging |
| Cybersecurity | Actieve sessies | Wie nu is aangemeld op het beheerpaneel | Beveiliging |
| Cybersecurity | Gevoelige wijzigingen | De laatste wijzigingen aan accounts, beveiliging, toegang en meldingen | Beveiliging |
| Cybersecurity | Sleutels en tokens | Sleutels die bijna verlopen of te oud zijn | Signalering |
| Cybersecurity | Laatste meldingen | De meldingen die het paneel het laatst verstuurde | Signalering |
| Cybersecurity | Kanalen voor meldingen | Of mail, webhook en SIEM zijn ingesteld en werken | Signalering |
| Gebruik | Bereik | Actieve gebruikers deze en vorige maand, en het deel van de doelgroep | Gebruik |
| Gebruik | Gebruik per maand | Gebruikers, gesprekken en vragen per maand | Gebruik |
| Gebruik | Apps buiten de chat | Taken, mislukte taken en duur per app over 30 dagen | Gebruik |
| Gebruik | Hulpmiddelen van de assistent | Geslaagde en mislukte aanroepen per hulpmiddel in 7 dagen, met de vaakste foutcode | Gebruik |
| Gebruik | Apps en hulpmiddelen in de chat | Gebruikers deze maand per app en hulpmiddel | Gebruik |
| Gebruik | Responstijd per model | Mediane tijd tot het antwoord, met een waarschuwing als een model trager wordt | Gebruik |
| Gebruik | Uploads | Geüploade bestanden per week en per soort | Gebruik |
| Gebruik | Waardering | Duimpjes per model, app en hulpmiddel in de laatste 4 weken | Waardering |
| Kosten | Kosten deze maand | Kosten tot nu toe, de verwachting en de kosten per gebruiker | Gebruik |
| Kosten | Maandbudget | Hoeveel van het budget is gebruikt en wat de verwachting is | Gebruik |
| Kosten | Kosten per model | Kosten en verzoeken per model deze maand | Gebruik |
| Kosten | Kosten per maand | De kosten per maand over het laatste jaar | Gebruik |

De groepsgrens uit [inzicht in gebruik](inzicht-gebruik.md#instellingen) (`GOVCHAT_INSIGHTS_MIN_GROUP`) geldt ook hier: een groep met te weinig gebruikers toont geen aantal.

## Voorinstellingen

| Voorinstelling | Blokken |
|---|---|
| Overzicht (standaard) | Kerncijfers, wat vraagt aandacht, mogelijke aanvallen, bereik, kosten, budget, fouten per soort, hulpmiddelen van de assistent, apps buiten de chat, responstijd, aanmeldingen, sleutels |
| Cybersecurity | Kerncijfers, mogelijke aanvallen, waar verbindingen vandaan komen, wat vraagt aandacht, aanmeldingen, adressen, controle, wijzigingen, sessies, kanalen, sleutels, meldingen |
| Gebruik | Kerncijfers, bereik, gebruik per maand, apps en hulpmiddelen in de chat, hulpmiddelen van de assistent, apps buiten de chat, responstijd, uploads, waardering |
| Kosten | Kosten deze maand, budget, bereik, kosten per model, kosten per maand |

## Bekijken

Bovenaan staan tabbladen. Het eerste tabblad is wat je normaal ziet: je eigen indeling, de standaardindeling of de voorinstelling. Met de andere tabbladen bekijk je een voorinstelling (Overzicht, Cybersecurity, Gebruik, Kosten) zonder iets op te slaan. Het paneel onthoudt je keuze tot je het tabblad of de browser sluit. Is de indeling voor iedereen vastgezet, dan staan er geen tabbladen.

## Periode kiezen

Rechtsboven staat de **periodekiezer**. Klik erop voor de snelle keuzes (*Vandaag*, *Gisteren*, *Laatste 7, 30 of 90 dagen*, *Deze maand*, *Vorige maand*) of vul een eigen periode in met *Van* en *Tot en met* (hooguit 400 dagen terug). Met de pijltjes ‹ en › ernaast schuif je de periode een even lange stap terug of vooruit.

Onder de tabbladen staat de **tijdlijn** van de laatste 90 dagen: boven de aanroepen van hulpmiddelen en taken in de apps per dag, onder de fouten. De gekozen periode heeft een gekleurd kader. Sleep het kader om de periode te verschuiven, sleep een rand om hem langer of korter te maken, of sleep ergens anders over de tijdlijn voor een nieuwe periode. Een stip boven een dag betekent dat het paneel die dag een [mogelijke aanval](beveiliging.md#mogelijke-aanvallen) herkende, in de kleur van de ernstigste. Het gearceerde deel van de foutenband valt buiten de bewaartermijn van het foutregister: daar zijn fouten niet meer bekend, wat iets anders is dan geen fouten. Ga met de muis over een dag om de aantallen te zien.

De blokken *Kerncijfers*, *Fouten per soort*, *Hulpmiddelen van de assistent*, *Apps buiten de chat* en *Mogelijke aanvallen* volgen de gekozen periode (*Mogelijke aanvallen* hooguit 90 dagen). *Waar verbindingen vandaan komen* kiest de kleinste periode van de kaart (vandaag, 7, 30 of 90 dagen) die de gekozen periode omvat. Ze vergelijken de cijfers met de periode van dezelfde lengte ervoor, bijvoorbeeld "+12% t.o.v. vorige periode". Rood betekent dat het slechter gaat, zoals meer fouten. Groen betekent dat het beter gaat. De andere blokken hebben een vaste periode, zoals *Deze maand* of *Nu*; dat staat bij de titel van het blok. Het foutregister bewaart fouten zo lang als de bewaartermijn van de [referentiecodes](referentiecodes.md#instellingen) (standaard 14 dagen). Kies je een oudere periode, dan zegt het blok dat de dagen ervoor leeg zijn.

De gekozen weergave en periode staan in het adres van de pagina, bijvoorbeeld `mijn-dashboard?weergave=cybersecurity&periode=30`. Zo kun je een collega met beheerrechten precies dezelfde weergave sturen.

Klik je in *Fouten per soort* op een soort, dan opent Foutmeldingen met alleen die fouten.

## Licht of donker

Het dashboard heeft een licht en een donker thema. Zonder eigen keuze volgt het de instelling van je systeem. Met de knop met de maan kies je zelf; de browser onthoudt die keuze. Het thema geldt alleen voor het dashboard.

## Presenteren

Met **Presenteren** verdwijnen het menu en de knoppen om aan te passen, en vult het dashboard het scherm als de browser dat toestaat. Het ververst dan elke minuut. Dat is handig op een scherm in de ruimte van het securityteam of in een overleg. Met **Stoppen met presenteren** of de Esc-toets stop je.

## Blokken lezen

Elk blok toont de belangrijkste cijfers bovenaan en daaronder een lijst met balken of een grafiek. Ga met de muis of het toetsenbord naar een staaf om de waarde te zien. Groen is geslaagd en rood is mislukt; de aantallen en percentages staan er altijd als tekst bij. Met **Details** ga je naar de pagina met alle gegevens. Het dashboard ververst zichzelf elke vijf minuten; met de knop met de ronde pijl ververs je het meteen.

De **wereldbol** in *Waar verbindingen vandaan komen* toont dezelfde gegevens als de kaart op de pagina [Beveiliging](beveiliging.md#de-kaart): alleen plaatsen, nooit adressen, en een plaats met te weinig verschillende adressen telt mee bij het land. Elke laag (mislukt of gelukt op het beheerpaneel of in de chat, en bezoek) zet je aan of uit met de knoppen ernaast. Sleep de bol om hem te draaien, of pauzeer het draaien met de knop eronder. Wie in het besturingssysteem minder beweging heeft gekozen, krijgt een stilstaande bol. De lijst naast de bol toont dezelfde plaatsen als tekst.

![De wereldbol met plaatsen van verbindingen in het donkere thema, met verzonnen gegevens](img/dashboard-wereldbol.png)

## Zelf inrichten

Kies **Aanpassen**. Elk blok krijgt dan knoppen en je kunt:

- een voorinstelling laden als begin;
- een blok toevoegen met één klik op de naam, of verwijderen met het kruisje;
- de volgorde wijzigen door een blok te slepen of met de pijltjes (die werken ook met het toetsenbord);
- per blok de grootte kiezen: S (een derde), M (half) of L (de hele breedte). Op een smal scherm staan alle blokken onder elkaar.

Het dashboard laat de wijziging meteen zien. Daarna kies je:

- **Opslaan als mijn indeling**: alleen jij ziet deze indeling.
- **Opslaan als standaard voor iedereen**: alle beheerders zonder eigen indeling zien deze indeling.
- **Mijn indeling verwijderen**: je ziet weer de standaardindeling.

## Standaardindeling en vastzetten

Wat een beheerder ziet, gaat in deze volgorde:

1. Zijn eigen indeling, als hij er een heeft en de indeling niet is vastgezet.
2. De standaardindeling die een beheerder heeft opgeslagen.
3. De voorinstelling uit *Voorinstelling voor de standaardindeling* (`GOVCHAT_DASHBOARD_PRESET`).

De instellingen staan onderaan het dashboard onder **Instellingen voor alle beheerders**. Zet **Iedereen ziet de standaardindeling** aan (`GOVCHAT_DASHBOARD_LOCKED`) als iedereen hetzelfde moet zien, bijvoorbeeld voor een vast overleg over informatiebeveiliging. Eigen indelingen blijven bewaard, maar worden niet gebruikt totdat je het weer uitzet. Met **Standaardindeling terug naar de voorinstelling** gooi je de opgeslagen standaardindeling weg.

## Instellingen

Zoals overal in het beheerpaneel gaat een waarde uit het paneel voor de waarde uit `.env`.

| Instelling | Variabele | Standaard |
|---|---|---|
| Voorinstelling voor de standaardindeling | `GOVCHAT_DASHBOARD_PRESET` | `overzicht` (of `cybersecurity`, `gebruik`, `kosten`) |
| Iedereen ziet de standaardindeling | `GOVCHAT_DASHBOARD_LOCKED` | `false` |
| Dashboard als startpagina na het aanmelden | `GOVCHAT_DASHBOARD_HOME` | `false`; geldt voor beheerders met volledig beheer, de anderen openen het overzicht |

Het paneel bewaart de instellingen in `private/dashboard-settings.json` en de indelingen in `private/dashboards.json`. Daarin staan alleen blokken, volgorde en grootte. Een eigen indeling staat onder een HMAC van de manier van aanmelden en de naam of het subject van de beheerder, met een willekeurige waarde die per installatie verschilt. Het bestand bevat dus geen namen. Bij [instellingen vergelijken en overzetten](instellingen-vergelijken.md) gaan de instellingen mee, de indelingen niet.

## Maandrapport

Kies **Maandrapport** op het dashboard of in het menu. Het rapport toont standaard de laatste volledige maand; met *Maand* kies je een andere maand uit het laatste jaar. Kies **Afdrukken of opslaan als PDF** en daarna in het afdrukvenster *Opslaan als PDF*. Het menu en de knoppen staan niet in de PDF.

Het rapport bevat:

- **Gebruik en kosten** van die maand: actieve gebruikers, gesprekken, vragen en kosten, met de verandering ten opzichte van de maand ervoor, de kosten per gebruiker, het budget, en tabellen per model en per app en hulpmiddel in de chat.
- **Kwaliteit, laatste weken**: apps buiten de chat en hulpmiddelen van de assistent (30 dagen, met geslaagde en mislukte aanroepen), fouten per soort (30 dagen), responstijd per model, uploads en waardering. Deze cijfers zijn niet per kalendermaand beschikbaar; het rapport zegt dat erbij.
- **Beveiliging**: aanmeldingen in de laatste 30 dagen, de controle van de instellingen op de dag van het rapport, gevoelige wijzigingen en meldingen in die maand, sleutels en open signalen.

Het rapport staat niet op de server; het wordt in je browser gemaakt uit dezelfde gegevens als het dashboard. Bewaar de PDF volgens de regels van je organisatie: er staan namen van beheerders in (bij gevoelige wijzigingen), net als op de pagina Beveiliging.
