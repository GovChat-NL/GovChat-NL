# Handleiding: onderdelen en beveiligingsgrenzen

## Onderdelen

- [manual-model.js](../services/admin-overlay/admin/lib/manual-model.js): het gevalideerde model, het opschonen van inhoud en het samenstellen van de inhoud per doelgroep.
- [manual-store.js](../services/admin-overlay/admin/lib/manual-store.js): de afgeschermde concept- en liveversie, revisies met optimistische vergrendeling, expliciet publiceren en terugzetten, en herstel dat bij twijfel weigert.
- [manual-context.js](../services/admin-overlay/admin/lib/manual-context.js): bepaalt de actuele configuratie en rechten van de ingelogde gebruiker.
- [manual-routes.js](../services/admin-overlay/admin/lib/manual-routes.js): leesroutes voor ingelogde browsers, afgeschermd beheer en begrensde leesroutes voor de interne agent.
- [manual-tools.js](../services/admin-overlay/admin/lib/manual-tools.js): welke tools van toepassing en zichtbaar zijn, los van de vraag of de verbinding gezond is.
- [manual-source-status.js](../services/admin-overlay/admin/lib/manual-source-status.js): optionele, begrensde statistieken van het vaste adres van de dienst. Diagnostische gegevens van de bron komen niet in het resultaat terecht.
- [koppeling met de broncode van LibreChat](../overlay/native/README.md): de ingangen, het losstaand verzenden van een vraag en het bewaren van het concept, bovenop de vastgepinde openbare release.

## Beveiligingsafspraken

De openbare activeringsgegevens bevatten alleen schakelaars en revisie-informatie, niet de inhoud van de handleiding. Leesverzoeken van de browser controleren de actuele aanmelding, en de server leidt zelf af wat de gebruiker kan en mag. Rollen, identiteiten of doorgestuurde bewijzen die de client aanlevert, gelden niet als autorisatie. Leesverzoeken van de interne agent vereisen aanmelding als dienst en de context van de gebruiker die bij het verzoek hoort. De inloggegevens van diensten blijven afgeschermde configuratie van de installatie.

Bij een onbekende of ingetrokken identiteit of configuratie wordt toegang geweigerd. Een verborgen hoofdstuk of onderwerp, en alles wat ernaar verwijst, kan niet weer zichtbaar worden door een ruimere instelling op een onderliggend onderdeel. De interne foutencatalogus zit in geen enkele weergave voor browser, afdrukken of zoeken. Een mislukte schrijfactie of een verouderde revisie kan er niet toe leiden dat oude of half bijgewerkte inhoud ongemerkt wordt gepubliceerd.

Wie inhoud mag bewerken, krijgt daarmee geen rechten op de onderliggende tools, brondocumenten, het delen van prompts of het operationele beleid. Uit de tekst van de handleiding volgt geen garantie over modellen, bewaartermijnen, privacy, de gezondheid van leveranciers of beschikbaarheid. Gegevens van de organisatie horen in beoordeelde configuratie van de installatie.

## Wat de tests dekken

De repository bevat unit- en API-fixtures, het opnieuw toepassen van de wijzigingen op de broncode van LibreChat, en tests met nagebootst verzenden en automatisch opslaan. Die testen de afspraken zonder echt account en zonder echte modelaanroep. Synthetische browserfixtures testen afmetingen, navigatie en het weigeren bij een ontbrekende koppeling. Het zijn geen acceptatietests van begin tot eind in LibreChat. [Controles voor ontwikkelaars](manual-development.md) beschrijft hoe je ze draait en welke beperking de typecontrole heeft. Een buildrecept toevoegen rolt niets uit en maakt geen dienst opnieuw aan.
