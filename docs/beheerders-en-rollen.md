# Beheerders en rollen in GovChat Admin

Beheerders melden bij GovChat Admin aan met hun eigen account bij de identiteitsprovider van de organisatie, dezelfde als voor de chat. Elke beheerder krijgt een of meer rollen op grond van zijn groepen. Zo ziet iedereen alleen wat bij zijn werk hoort, staat in het [wijzigingslogboek](wijzigingslogboek.md) wie wat heeft gewijzigd, en hoeft er bij het vertrek van een beheerder geen wachtwoord voor iedereen te veranderen.

Het gedeelde wachtwoord (`GOVCHAT_ADMIN_PASSWORD`) blijft mogelijk. Het is bedoeld voor kleine installaties en als noodtoegang, en is minder geschikt: het geeft altijd volledig beheer en het logboek laat niet zien wie het gebruikte.

## Rollen

| Rol | Ziet | Mag wijzigen |
|---|---|---|
| Volledig beheer | Alle pagina's | Alles, ook de beheerders en rollen |
| Teksten en mededelingen | Overzicht, status, handleiding, rondleiding, mededeling | Handleiding, rondleiding en mededeling |
| Apps en toegang | Overzicht, status, apps, toegang tot apps | Apps, startscherm en toegang tot apps |
| Alleen lezen | Alle pagina's | Niets |

Iemand met meer groepen krijgt alle bijbehorende rollen. Iemand zonder een van de ingestelde groepen kan niet aanmelden. Wie met het gedeelde wachtwoord aanmeldt, heeft volledig beheer.

Een pagina buiten je rol staat niet in het menu en geeft een melding als je hem toch opent. Op een pagina die je alleen mag bekijken, staat bovenaan dat opslaan wordt geweigerd. De server controleert elke wijziging; het menu is alleen gemak.

## Instellen

### 1. De identiteitsprovider

Registreer GovChat Admin bij de identiteitsprovider. Je kunt de app-registratie van de chat hergebruiken: voeg dan alleen het terugkeeradres toe. Het terugkeeradres is het adres waarop beheerders GovChat Admin openen, met `/auth/callback` erachter, bijvoorbeeld `https://beheer.voorbeeld.nl/auth/callback`. Staat GovChat Admin achter een proxy met een padvoorvoegsel, dan hoort dat voorvoegsel erbij.

Zet daarna in `.env`:

| Variabele | Waarde |
|---|---|
| `GOVCHAT_ADMIN_OIDC_ISSUER` | De uitgever. Bij Entra ID `https://login.microsoftonline.com/<tenant-id>/v2.0`, net als bij de chat. |
| `GOVCHAT_ADMIN_OIDC_CLIENT_ID` | De client-id van de app-registratie. |
| `GOVCHAT_ADMIN_OIDC_CLIENT_SECRET` | Het clientgeheim. Leeg bij een publieke client. |
| `GOVCHAT_ADMIN_OIDC_REDIRECT_URI` | Het terugkeeradres, precies zoals bij de identiteitsprovider geregistreerd. |
| `GOVCHAT_ADMIN_OIDC_GROUPS_CLAIM` | De claim met groepen of rollen. Leeg is `groups`. Een geneste claim mag met punten, zoals `realm_access.roles` bij Keycloak. |
| `GOVCHAT_ADMIN_OIDC_SCOPE` | Leeg is `openid profile email`. |
| `GOVCHAT_ADMIN_OIDC_NAME_CLAIM` | De claim met de naam in het logboek. Leeg is `name`, daarna `preferred_username` en `email`. |
| `GOVCHAT_ADMIN_OIDC_BUTTON_LABEL` | De tekst op de aanmeldknop. Leeg is *Aanmelden met je organisatieaccount*. |

Herstart daarna GovChat Admin. Ontbreekt er iets of klopt een waarde niet, dan blijft aanmelden via de identiteitsprovider uit en staat de reden in het log van de container en op de pagina **Beheerders en rollen**.

**Bij Microsoft Entra ID.** Laat de app-registratie groepen in het ID-token zetten (*Token configuration → Add groups claim*), of maak app-rollen aan en zet `GOVCHAT_ADMIN_OIDC_GROUPS_CLAIM=roles`. App-rollen hebben de voorkeur: met meer dan 200 groepen zet Entra ID geen groepen meer in het token, en dan kan niemand aanmelden. Het log meldt dat. Een beveiligingsgroep geef je op met zijn object-id, een app-rol met zijn waarde.

### 2. Welke groep welke rol krijgt

Zet de groepen per rol in `.env`, gescheiden door komma's:

```
GOVCHAT_ADMIN_GROUPS_BEHEER='<object-id van de groep functioneel beheer>'
GOVCHAT_ADMIN_GROUPS_TEKSTEN='<object-id van de groep communicatie>'
GOVCHAT_ADMIN_GROUPS_APPS=''
GOVCHAT_ADMIN_GROUPS_LEZEN='<object-id van de groep informatiebeveiliging>'
```

Daarna kun je ze aanpassen in **GovChat Admin → Toegang en controle → Beheerders en rollen**. Wat je daar opslaat gaat voor de waarde uit `.env`, net als bij de naam van de assistent. Met *Serverwaarde gebruiken* ga je terug naar `.env`. Een gewijzigde rol geldt vanaf de volgende aanmelding; wie al is aangemeld, houdt tot het afmelden zijn oude rol, hooguit 24 uur.

### 3. Het gedeelde wachtwoord uitzetten

Werkt aanmelden met eigen accounts, zet dan het gedeelde wachtwoord uit op dezelfde pagina, of met `GOVCHAT_ADMIN_PASSWORD_LOGIN=false` in `.env`. Het paneel gaat voor.

Om te voorkomen dat niemand meer kan aanmelden, weigert het paneel:

- het wachtwoord uitzetten als je zelf met het wachtwoord bent aangemeld. Meld eerst aan via de identiteitsprovider; dan weet je dat die aanmelding werkt;
- het wachtwoord uitzetten zonder een groep met volledig beheer;
- een wijziging waarna je zelf geen volledig beheer meer hebt.

Zonder werkende identiteitsprovider blijft het wachtwoord altijd werken, ook als de instelling uit staat. Raakt de identiteitsprovider onbereikbaar, zet dan `GOVCHAT_ADMIN_PASSWORD_LOGIN=true` in `.env`, verwijder de regel `passwordLogin` uit `admin-accounts.json` in de datamap en herstart GovChat Admin.

## Wat er wordt bewaard

De sessie staat alleen in het geheugen van GovChat Admin en vervalt na 24 uur of bij afmelden. Daarin staan de naam, de rollen en alleen die groepen die een rol geven. Tokens van de identiteitsprovider worden niet bewaard. Het logboek bewaart de naam van de beheerder bij elke aanmelding en wijziging; zie [wijzigingslogboek](wijzigingslogboek.md) voor de bewaartermijn. De groepen per rol staan in `admin-accounts.json` in de datamap, alleen leesbaar voor de dienst.

Afmelden in GovChat Admin meldt je niet af bij de identiteitsprovider. Op een gedeelde computer meld je je daar ook af.

## Beperkingen

- De rol bepaalt welke pagina's iemand ziet en wat hij mag wijzigen. Lezen via de achterliggende API is voor elke aangemelde beheerder mogelijk, ook voor onderdelen buiten zijn rol.
- Een nieuwe beheerroute valt automatisch onder volledig beheer. Een ontwikkelaar die een pagina aan een beperkte rol wil geven, deelt hem in in `lib/admin-accounts.js` (`PAGE_AREAS` en `WRITE_AREAS`); de test `tests/manual/admin-accounts.test.js` controleert die tabel.
