# Toetsvragen per functionaliteit

Een functionaliteit van GovChat-NL gaat pas aan als de organisatie haar heeft getoetst op privacy, informatiebeveiliging en de AI-verordening (AI Act). Deze vragenlijst helpt de functioneel beheerder om die toets bij de FG, de CISO en de AI-officer voor te bereiden. Het is geen vervanging van een DPIA, een risicoanalyse of de eigen beoordelingskaders van de organisatie, maar de vragen die daar steeds terugkomen.

De [losse functionaliteiten](functionaliteiten.md) (Versimpelaar, Vertaler, Transcriptie, Anonimiseren, Beleidskompas en Afbeeldingen maken) hebben de antwoorden al, onder de kop *Toets* in `functionaliteiten/<naam>/README.md`. Een test controleert dat elke vraag daar een antwoord heeft. Een nieuwe functionaliteit beantwoordt deze vragen in haar eigen document in `docs/`, onder een kop *Toets* (zie de [eisen aan een functionaliteit](../CONTRIBUTING.md#eisen-aan-een-functionaliteit)). Bestaande documenten krijgen die kop stap voor stap; tot dan staan de antwoorden verspreid in het document, meestal onder privacy, opslag en instellingen. Ontbreekt een antwoord, vraag het dan na bij de ontwikkelaar voordat je de toets aanvraagt. Hoe de toets past in de uitrol, staat in [hoe het werkt](hoe-het-werkt.md).

## Wanneer toets je

- bij een nieuwe functionaliteit, voordat je haar aanzet;
- bij een nieuwe MINOR- of MAJOR-versie van een functionaliteit die aan staat;
- bij een release van de kern waarin onder **Nieuw** of **Let op bij bijwerken** iets staat dat een functionaliteit raakt die aan staat, of waardoor gegevens ergens anders heen gaan.

Een patchrelease met alleen herstellingen toets je niet opnieuw.

## Wat het doet

1. Voor wie is de functionaliteit, en wat doet ze? Welke stappen zet een gebruiker?
2. Wanneer werkt ze goed, en hoe zie je dat?
3. Wat gebeurt er als je haar uitzet? Blijft er iets draaien of staan?

## Gegevens (FG)

4. Welke gegevens gaan erin? Kunnen daar persoonsgegevens of bijzondere persoonsgegevens in zitten?
5. Waar gaan die gegevens heen: alleen naar onderdelen op de eigen server, naar het eigen taalmodel, of naar een externe dienst? Welke?
6. Wat wordt er bewaard, waar, en hoe lang? Kan de beheerder de bewaartermijn instellen?
7. Wie kan de gegevens zien: alleen de gebruiker zelf, collega's met wie hij deelt, beheerders?
8. Komen gegevens in logbestanden terecht?
9. Kan een gebruiker zijn gegevens zelf verwijderen?

## Beveiliging (CISO)

10. Welke onderdelen draaien er extra (containers, workflows), en hebben die verkeer naar buiten?
11. Welke geheimen zijn nodig, en staan die alleen in `.env`?
12. Hoe wordt de gebruiker vastgesteld? Komt die uit een gecontroleerd token, en nooit uit wat het taalmodel invult?
13. Wordt externe inhoud (documenten, webpagina's, berichten) als gegevens behandeld en niet als instructie voor het model?
14. Zijn de gebruikte images vastgepind op een versie?
15. Is de toegang te beperken tot bepaalde groepen (zie [toegang tot apps](toegang-tot-apps.md))?

## AI-verordening (AI-officer)

16. Welk taalmodel wordt gebruikt, en kan de organisatie dat zelf kiezen?
17. Valt de toepassing onder een hoog-risicocategorie van de AI-verordening? Waarom wel of niet?
18. Ziet de gebruiker dat een tekst door AI is gemaakt (transparantie)?
19. Neemt de functionaliteit zelf een besluit over een persoon, of ondersteunt ze alleen een mens die besluit?
20. Wat weet de gebruiker over de beperkingen, en waar staat dat (handleiding, rondleiding, waarschuwing onder de chat)?

## Vastleggen

Leg per functionaliteit en versie het besluit vast, met de datum en een verwijzing naar het dossier. In de [uitrolrepository](uitrolrepository.md) gaat dat in de map `toetsen/`. Zet daar geen persoonsgegevens of vertrouwelijke stukken in.
