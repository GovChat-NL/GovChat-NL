"""Recall of the local detection on invented Dutch sentences.

Each case: the text, the passages that must be proposed (with their kind) and
passages that must not be proposed. Every name, number and address is invented.
A new miss found in practice belongs here as a case, next to its fix.
"""
import detect

# (text, [(expected substring, kind)], [substrings that must NOT be proposed])
CASES = [
 ("De heer J. de Vries woont aan de Dorpsstraat 12, 6211 AB Maastricht.", [("J. de Vries","naam"),("Dorpsstraat 12","adres"),("6211 AB","adres")], ["Maastricht"]),
 ("Mevrouw A.B.C. van den Heuvel-Jansen heeft bezwaar gemaakt.", [("A.B.C. van den Heuvel-Jansen","naam")], []),
 ("Contactpersoon: Mohammed El Idrissi, tel. 06 1234 5678.", [("Mohammed El Idrissi","naam"),("06 1234 5678","telefoon")], []),
 ("Bel mij op +31 6 12345678 of 0031612345678.", [("+31 6 12345678","telefoon"),("0031612345678","telefoon")], []),
 ("Het kantoor is bereikbaar via 043-3891234 en (077) 359 12 34.", [("043-3891234","telefoon"),("(077) 359 12 34","telefoon")], []),
 ("Mijn BSN is 123456782.", [("123456782","bsn")], []),
 ("Burgerservicenummer: 1234.56.782", [("1234.56.782","bsn")], []),
 ("Overmaken naar NL02RABO0123456789 t.n.v. K. Bakker.", [("NL02RABO0123456789","iban"),("K. Bakker","naam")], []),
 ("iban nl91 abna 0417 1643 00 graag gebruiken", [("nl91 abna 0417 1643 00","iban")], []),
 ("Rekening BE68 5390 0754 7034 en DE89370400440532013000.", [("BE68 5390 0754 7034","iban"),("DE89370400440532013000","iban")], []),
 ("De auto met kenteken GH-123-K stond fout geparkeerd; ook 12-ABC-3 en kenteken gh123k.", [("GH-123-K","kenteken"),("12-ABC-3","kenteken"),("gh123k","kenteken")], []),
 ("Geboren op 3 februari 1978 te Heerlen.", [("3 februari 1978","geboortedatum")], []),
 ("Geboortedatum: 03-02-1978", [("03-02-1978","geboortedatum")], []),
 ("geb. 3-2-'78, wonende te Sittard", [("3-2-'78","geboortedatum")], []),
 ("Stuur een mail naar jan.jansen@voorbeeld.example of J_Pietersen+woo@mail.voorbeeld.example.", [("jan.jansen@voorbeeld.example","email"),("J_Pietersen+woo@mail.voorbeeld.example","email")], []),
 ("Met vriendelijke groet,\nSophie van Dijk\nBeleidsmedewerker", [("Sophie van Dijk","naam")], ["Beleidsmedewerker"]),
 ("Van: Pieter-Jan Smeets\nAan: Yusuf Öztürk; Chloé Dubois", [("Pieter-Jan Smeets","naam"),("Yusuf Öztürk","naam"),("Chloé Dubois","naam")], []),
 ("Aanwezig: Bakker, Jansen, De Groot en mw. Ten Have.", [("Bakker","naam"),("Jansen","naam"),("De Groot","naam"),("Ten Have","naam")], []),
 ("Familie Peeters woont op Kerkplein 3a bus 2 in 5911 XZ Venlo.", [("Peeters","naam"),("Kerkplein 3a","adres"),("5911 XZ","adres")], []),
 ("Postbus 5700, 6202 MA Maastricht", [], []),
 ("De vergadering is op 12 maart 2026 in het Gouvernement.", [], ["12 maart 2026","Gouvernement"]),
 ("Zaaknummer 2026-012345 en dossier Z/26/123456 zijn gekoppeld.", [], ["2026-012345"]),
 ("Het bedrag van € 12.345,67 is op 01-02-2026 betaald.", [], ["12.345,67","01-02-2026"]),
 ("Artikel 5.1 lid 2 onder e van de Woo is toegepast.", [], ["5.1"]),
 ("Provinciale Staten van Limburg en de gemeente Venlo overleggen.", [], ["Provinciale Staten","Limburg","Venlo"]),
 ("De heer Van der Meer (voorzitter) opent de vergadering. Van der Meer sluit om 22.00 uur.", [("Van der Meer","naam")], ["22.00"]),
 ("dhr. W. Janssen-van der Velden en zijn echtgenote Maria", [("W. Janssen-van der Velden","naam"),("Maria","naam")], []),
 ("Ik, ondergetekende, Jeroen Willems, verklaar dat", [("Jeroen Willems","naam")], []),
 ("Paspoortnummer NXR4P2K81 en rijbewijs 4912345678.", [], []),
 ("Hij woont Burgemeester Ceulenstraat 45-II, 6212CT te Maastricht.", [("Burgemeester Ceulenstraat 45","adres"),("6212CT","adres")], []),
 ("KvK-nummer 12345678, btw NL001234567B01.", [], []),
 ("VAN: SANNE VERBEEK  AAN: HAKAN YILMAZ", [("SANNE VERBEEK","naam"),("HAKAN YILMAZ","naam")], []),
 ("groetjes Tim", [("Tim","naam")], []),
 ("De klacht van patiënt de Boer over dr. Aarts.", [("de Boer","naam"),("Aarts","naam")], []),
 ("LinkedIn: linkedin.example/in/karin-vos en @karinvos1984", [], []),
 ("Tel: 06-12 34 56 78 / mobiel 0612345678 / +31(0)612345678", [("06-12 34 56 78","telefoon"),("0612345678","telefoon"),("+31(0)612345678","telefoon")], []),
 ("Betaald op 01-02 2026, factuur 020 2026 0001 en bedrag 1 250 000 euro.", [], ["01-02 2026"]),
 ("Bel 0800-1234 of 14 043 voor de gemeente.", [], []),
 ("Rekening NL91ABNA0417164300 (valide) en nl91abna0417164300.", [("NL91ABNA0417164300","iban"),("nl91abna0417164300","iban")], []),
 ("In het verslag van 3 maart staat dat de wethouder akkoord is.", [], ["3 maart","wethouder"]),
 ("Het perceel Maastricht K 1234 is verkocht aan Bouwbedrijf Janssen B.V.", [], []),
 ("H.J.M. (Henk) Verstappen, geb. 12 mrt 1965", [("Verstappen","naam"),("12 mrt 1965","geboortedatum")], []),
 ("Naam: O'Connor-de la Fuente, voornaam: Maria José", [("O'Connor-de la Fuente","naam"),("Maria José","naam")], []),
 ("Witte tekst: Hakan Yilmaz BSN 111222333", [("Hakan Yilmaz","naam"),("111222333","bsn")], ["BSN"]),
 ("AANVRAGER: P.J. VAN DER LINDEN, BSN 111222333, IBAN NL91ABNA0417164300", [("P.J. VAN DER LINDEN","naam"),("111222333","bsn"),("NL91ABNA0417164300","iban")], ["BSN","IBAN"]),
 ("Naam Adres Telefoon BSN\nSanne Verbeek Molenweg 14, 5911 AB Venlo 06-12345678 111222333", [("Sanne Verbeek","naam"),("06-12345678","telefoon"),("111222333","bsn")], ["BSN","Telefoon"]),
 ("De leges zijn terugbetaald op rekening\nNLO1 ABNA 0417 1643 00, BSN 111222333.", [("NLO1 ABNA 0417 1643 00","iban"),("111222333","bsn")], []),
 ("en de heer PJ. van der Linden.", [("PJ. van der Linden","naam")], []),
 ("mailto:info@gemeente.example; www.voorbeeld.example/contact", [("info@gemeente.example","email")], []),
 ("Paspoortnummer: NPF4K2R81, rijbewijsnummer 4912345678.", [("NPF4K2R81","nummer"),("4912345678","nummer")], []),
 ("Documentnummer identiteitskaart: IRD8K53L7", [("IRD8K53L7","nummer")], []),
 ("V-nummer 2345678901, personeelsnr. 104523 en patiëntnummer: 7654321", [("2345678901","nummer"),("104523","nummer"),("7654321","nummer")], []),
 ("Relatienummer zorgverzekering 123456789", [("123456789","nummer")], ["zorgverzekering"]),
 ("Het klantnummer staat op pagina 3 van documentnummer DOC-00012345.", [], ["3", "DOC-00012345", "pagina"]),
 ("Zaaknummer 2024-12345, KvK-nummer 12345678.", [], ["2024-12345", "12345678"]),
 ("Woonadres: Burgemeester Ceulenstraat 14-II, Maastricht", [("Burgemeester Ceulenstraat 14-II","adres")], []),
 ("Provincie Limburg, Limburglaan 10, 6229 GA Maastricht", [("Limburglaan 10","adres")], ["Provincie Limburg"]),
 ("Kenteken: GH-123-K\nKlantnummer 60451277", [("GH-123-K","kenteken"),("60451277","nummer")], ["Klantnummer"]),
 ("Het Waterschap Limburg, het Deltaprogramma Maas en Aannemersbedrijf Janssen zijn geraadpleegd over de Nota van Antwoord.", [], ["Waterschap", "Deltaprogramma", "Janssen", "Nota"]),
 ("Stichting Verbeek steunt het plan; mevrouw Schaap ook.", [("Schaap","naam")], ["Stichting", "Verbeek"]),
 ("Ondertekenaar: mr. drs. J. Jansen; advies van prof. dr. ir. A.B. de Groot.", [("J. Jansen","naam"),("A.B. de Groot","naam")], ["drs", "prof"]),
 ("Aan: 'Dubois, Thomas' <thomas.dubois@voorbeeld.example>; Wit, M. de (Maarten)", [("Dubois, Thomas","naam"),("Wit, M. de (Maarten)","naam"),("thomas.dubois@voorbeeld.example","email")], []),
 # A role word and a comma before the name: not a reversed name ("Bakker" must not stay readable).
 ("Verzoeker, Kees Bakker, stelt dat het besluit onjuist is.", [("Kees Bakker","naam")], ["Verzoeker"]),
 ("Ondergetekende, Jan de Vries, wonende aan de Lindelaan 12, maakt bezwaar.", [("Jan de Vries","naam"),("Lindelaan 12","adres")], ["Ondergetekende"]),
 ("Aanvrager, Petra Jansen, wil een schuur bouwen.", [("Petra Jansen","naam")], ["Aanvrager"]),
 ("Ondergetekende, Jan van den Berg, maakt bezwaar.", [("Jan van den Berg","naam")], ["Ondergetekende"]),
 ("Verbeek, Sanne; Amrani, Fatima el; Linden, P.J. van der", [("Verbeek, Sanne","naam"),("Amrani, Fatima el","naam"),("Linden, P.J. van der","naam")], []),
 ("Betreft: Bezwaar, Aanvraag en Beroep", [], ["Bezwaar", "Aanvraag"]),
 ("Aanwezig: M. uit den Bogaard, Abdelkarim Ait Ben Haddou en Sanne V.", [("M. uit den Bogaard","naam"),("Abdelkarim Ait Ben Haddou","naam"),("Sanne V.","naam")], []),
 ("Mailadres: p.de.vries(at)voorbeeld.example; @sanne.verbeek kun jij dit oppakken?", [("p.de.vries(at)voorbeeld.example","email"),("@sanne.verbeek","naam")], []),
 ("SANNE VERBEEK\nMOLENWEG 14\n5911 AB VENLO", [("SANNE VERBEEK","naam"),("MOLENWEG 14","adres"),("5911 AB","adres")], []),
 ("Mevrouw Limburg heeft gebeld.", [("Limburg","naam")], []),
]


def _hits(text):
    return [(hit["start"], hit["end"], hit["kind"]) for hit in detect.detect(text)]


def test_every_expected_passage_is_proposed_with_its_kind():
    missed = []
    for text, expected, _ in CASES:
        hits = _hits(text)
        for passage, kind in expected:
            at = text.index(passage)
            if not any(start <= at and end >= at + len(passage) and found == kind for start, end, found in hits):
                missed.append((passage, kind, text))
    assert missed == []


def test_ordinary_words_dates_and_places_are_left_alone():
    wrong = []
    for text, _, forbidden in CASES:
        found = [text[start:end] for start, end, _ in _hits(text)]
        wrong += [(passage, text) for passage in forbidden if any(passage in hit or hit in passage for hit in found)]
    assert wrong == []
