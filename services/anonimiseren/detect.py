"""Detection of personal data in Dutch text, fully local.

Names, addresses, phone numbers, e-mail addresses and citizen service numbers
come from Deduce (rules and Dutch name lists, no language model). A few
patterns that Deduce does not cover are added here. Every hit is a proposal:
a person decides in the app what is actually redacted.
"""
from __future__ import annotations

import re
import threading

KINDS = ("naam", "adres", "telefoon", "email", "bsn", "iban", "kenteken", "geboortedatum", "nummer")
_DEDUCE_KINDS = {"persoon": "naam", "locatie": "adres", "telefoonnummer": "telefoon", "emailadres": "email", "bsn": "bsn"}
# Medical and noisy annotators of Deduce that do not fit government documents.
_DISABLED = {"dates", "ages", "institutions", "urls", "placename", "patient_name", "eponymous_disease", "identifier"}
_TITLES = re.compile(r"^(?:de\s+heer|de\s+heren|dhr\.?|heer|mevrouw|mevr\.?|mw\.?|mr\.?|drs\.?|dr\.?|ir\.?|ing\.?|prof\.?|gedeputeerde|wethouder|burgemeester|commissaris|minister|staatssecretaris|raadslid|statenlid|griffier)\s+", re.IGNORECASE)

_IBAN = re.compile(r"(?<![A-Za-z0-9])[A-Za-z]{2}\d{2}(?:[ ]?[A-Za-z0-9]{4}){2,7}(?:[ ]?[A-Za-z0-9]{1,3})?(?![A-Za-z0-9])")
# A Dutch account number with a typing error is still an account number.
# The same number as OCR may read it: a letter O, I or l where a digit stands.
_IBAN_LOOSE = re.compile(r"(?<![A-Za-z0-9])NL[0-9OIl]{2}[ ]?[A-Z]{4}(?:[ ]?[0-9OIl]){10}(?![A-Za-z0-9])")
_IBAN_NL = re.compile(r"NL\d{2}[A-Z]{4}\d{10}")
_PLATE = re.compile(
    r"(?<![A-Za-z0-9-])(?:[A-Z]{2}-\d{2}-\d{2}|\d{2}-\d{2}-[A-Z]{2}|\d{2}-[A-Z]{2}-\d{2}|[A-Z]{2}-\d{2}-[A-Z]{2}|[A-Z]{2}-[A-Z]{2}-\d{2}|\d{2}-[A-Z]{2}-[A-Z]{2}"
    r"|\d{2}-[A-Z]{3}-\d|\d-[A-Z]{3}-\d{2}|[A-Z]{2}-\d{3}-[A-Z]|[A-Z]-\d{3}-[A-Z]{2}|[A-Z]{3}-\d{2}-[A-Z]|[A-Z]-\d{2}-[A-Z]{3}|\d-[A-Z]{2}-\d{3}|\d{3}-[A-Z]{2}-\d)(?![A-Za-z0-9-])"
)
_MONTHS = "januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december|jan|feb|mrt|apr|jun|jul|aug|sep|sept|okt|nov|dec"
_BIRTH = re.compile(
    r"(?:geboren(?:\s+op)?|geboortedatum|geb\.(?:\s*datum)?)\s*:?\s*(\d{1,2}[-/. ]\d{1,2}[-/. ]['’]?\d{2,4}|\d{1,2}\s+(?:" + _MONTHS + r")\.?\s+['’]?\d{2,4})",
    re.IGNORECASE,
)
# Dutch numbers in the notations Deduce does not know: +31, 0031, (0)6 and an area code in brackets.
_PHONE = re.compile(
    r"(?<![\w+])(?:0[1-9]\d{0,2}-\d{6,8}|(?:\+|00)31[ .-]?(?:\(0\)[ .-]?)?[1-9](?:[ .-]?\d){8}|\(0\d{1,3}\)[ .-]?\d(?:[ .-]?\d){5,6}|0[1-9]\d{0,2}[ -]\d{2,4}(?:[ ]\d{2,4}){1,3})(?!\d)"
)
# A citizen service number written with dots or spaces, when the text says what it is.
_BSN = re.compile(r"(?:bsn|burgerservicenummer|sofinummer|sofi-nummer)(?:[- ]?nummer)?\s*(?:is|:)?\s*(\d(?:[ .]?\d){7,8})(?!\d)", re.IGNORECASE)
# A licence plate without dashes, when the text says what it is.
_PLATE_PLAIN = re.compile(r"kenteken\s*:?\s*([A-Za-z0-9]{6})(?![A-Za-z0-9-])", re.IGNORECASE)
_PLATE_SHAPE = re.compile(r"(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9]{6}")
# A number that belongs to one person, when the text says what it is: a passport, a driving licence, a staff number.
# "Documentnummer" alone is usually the number of a file, so it only counts next to the kind of identity document.
_NUMBER_OWNER = (
    r"paspoort|rijbewijs|identiteitskaart|identiteitsbewijs|id-?kaart|id-?bewijs|vreemdelingen|personeels|pati[eë]nt(?:en)?|cli[eë]nt(?:en)?"
    r"|klant(?:en)?|relatie|polis|leerling(?:en)?|student(?:en)?|verzekerden?|lidmaatschaps|v-"
)
_NUMBER = re.compile(
    r"(?<![^\W\d_])(?:(?:" + _NUMBER_OWNER + r")[- ]?(?:nummer|nr\.?)"
    r"|documentnummer\s+(?:van\s+(?:het|de|een)\s+)?(?:paspoort|rijbewijs|identiteitskaart|identiteitsbewijs|id-?kaart|id-?bewijs))"
    r"(?:[ ]+[^\W\d_]+){0,2}?\s*(?:is|:)?\s*((?=[A-Za-z0-9.-]*\d)[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*)",
    re.IGNORECASE,
)
# "Dorpsstraat 14-II", "Kade 3 hs": the part of a house number that Deduce leaves out.
_HOUSE_SUFFIX = re.compile(r"(?:-(?:[IVX]{1,4}|hs|bis|[A-Za-z]|\d{1,4})|[ ](?:hs|bis|[IVX]{2,4}))(?![\w-])")
# "Waterschap Limburg", "Stichting Janssen", "Nota van Antwoord": what starts with such a word is an organisation or a document.
_ORGANISATION = re.compile(r"(?:\w*schap|\w*programma|\w*bedrijf|stichting|vereniging|co[oö]peratie|ministerie|gemeente|nota)\s", re.IGNORECASE)
_STARTS_WITH_PARTICLE = re.compile(r"(?:den|der|de|het|'t|’t)\s", re.IGNORECASE)
_PARTICLE_BEFORE = re.compile(r"(?<![^\W\d_])(?:uit|op|in|aan|van|over|voor)\s+$", re.IGNORECASE)
_NAME_MORE = re.compile(r"(?:\s+(?:Ben|Bin|Bint|Ibn|Ait|El|Al)\s+[A-ZÀ-Ý][^\W\d_]+)+|\s[A-Z]\.(?![^\W_])(?!\s*[A-Z]\.)")
# "Dubois, Thomas", "Wit, M. de (Maarten)", "Linden, P.J. van der": family name first, as mail programs list people.
_REVERSED = re.compile(
    r"(?:^|(?<=[;:\"'“‘<(\n]))[ \t]*((?:[A-ZÀ-Ý][^\W\d_]+)(?:[- ][A-ZÀ-Ý][^\W\d_]+)?),[ ](?:([A-Z]\.(?:[ ]?[A-Z]\.){0,5})|([A-ZÀ-Ý][^\W\d_]+(?:-[A-ZÀ-Ý][^\W\d_]+)?))"
    r"((?:[ ](?:van|von|de|der|den|het|ter|ten|te|el|al|op|in|uit|aan|'t|’t|la|le|du)){1,3}(?![^\W\d_]))?([ ]?\([A-ZÀ-Ý][^\W\d_]+\))?",
    re.MULTILINE,
)
# An address written around an "at" in brackets, and a mention of an account.
_EMAIL_AT = re.compile(r"(?<![\w.+-])[\w.+-]+[ ]?[\[(](?:at|apenstaartje)[\])][ ]?[\w-]+(?:\.[\w-]+)+(?![\w-])", re.IGNORECASE)
_MENTION = re.compile(r"(?<![\w.@/])@[A-Za-z][\w]*(?:\.[\w]+)*(?![\w@])")
# "provincie Limburg" is not somebody called Limburg, "mevrouw Limburg" is.
_ADDRESSED = re.compile(r"(?:heer|dhr\.?|meneer|mevrouw|mevr\.?|mw\.?|familie|fam\.?)\s+$", re.IGNORECASE)
# "Provinciale Staten van Limburg", "wonende te Venlo": a place, not a family name.
_PROVINCES = {"drenthe", "flevoland", "friesland", "fryslân", "gelderland", "groningen", "limburg", "noord-brabant", "brabant", "noord-holland", "overijssel", "utrecht", "zeeland", "zuid-holland", "nederland"}
_PLACE_PHRASE = re.compile(r"^(?:te|in|uit|naar|bij)\s+\S+$|^van\s+(\S+)$")
_NAME_PREFIX = re.compile(r"(?<![^\W\d_])(?:[OD]['’])$")
_INITIALS_BEFORE = re.compile(r"(?<![^\W\d_])((?:[A-Z]\.[ ]?){1,6})\s*\($")
_SENTENCE_END = re.compile(r"(?<=[^\W\d_A-Z]{2})[.!?]\s+[A-Z]")
_LOWER_TAIL = re.compile(r"(?:\s+[a-z]+)+\s*$")
_ABBREVIATIONS = {"BSN", "IBAN", "KVK", "BTW", "BIC", "VAN", "AAN", "CC", "BCC", "TEL", "NR", "BV", "NV", "VOF", "WOO", "AVG", "GS", "PS", "BW"}
# Also "PJ." as OCR sometimes reads "P.J.".
_INITIALS = re.compile(r"(?<![^\W\d_])(?:(?:[A-Z]\.[ ]?){1,6}|[A-Z]{2,3}\.[ ]?)$")
_CAPS_WORD = re.compile(r"\b[^\W\d_]{2,}\b")


def _phone_length(value: str) -> bool:
    digits = re.sub(r"\D", "", value.replace("(0)", ""))
    return len(digits) == (11 if digits.startswith("31") and not value.lstrip().startswith("0") else 13 if digits.startswith("0031") else 10)


def _eleven(value: str) -> bool:
    digits = re.sub(r"\D", "", value).zfill(9)
    return len(digits) == 9 and sum(int(d) * w for d, w in zip(digits, (9, 8, 7, 6, 5, 4, 3, 2, -1))) % 11 == 0 and digits != "000000000"


def _place_phrase(text: str, start: int, end: int) -> bool:
    phrase = _PLACE_PHRASE.match(text[start:end])
    if not phrase:
        return False
    if phrase.group(1) is None:
        return True
    return phrase.group(1).lower() in _PROVINCES


def _title_cased(text: str) -> str | None:
    """Text with words in capitals written as names (same length), or None when there are none."""
    changed = False

    def lower(match):
        nonlocal changed
        word = match.group()
        if not word.isupper():
            return word
        titled = word[0] + word[1:].lower()
        if len(titled) != len(word):
            return word
        changed = True
        return titled

    result = _CAPS_WORD.sub(lower, text)
    return result if changed else None
_EMAIL = re.compile(r"(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+(?![\w-])")

_lock = threading.Lock()
_deduce = None


def _engine():
    global _deduce
    with _lock:
        if _deduce is None:
            from deduce import Deduce
            _deduce = Deduce()
        return _deduce


def _iban_valid(value: str) -> bool:
    compact = re.sub(r"\s", "", value).upper()
    if not 15 <= len(compact) <= 34:
        return False
    if _IBAN_NL.fullmatch(compact):
        return True
    moved = compact[4:] + compact[:4]
    return int("".join(str(int(ch, 36)) for ch in moved)) % 97 == 1


def _deduce_hits(text: str) -> list[tuple[int, int, str]]:
    # Deduce is not safe for concurrent use.
    with _lock_run:
        document = _engine().deidentify(text, disabled=_DISABLED)
    hits = []
    for annotation in document.annotations:
        kind = _DEDUCE_KINDS.get(annotation.tag)
        if not kind:
            continue
        start, end = annotation.start_char, annotation.end_char
        if kind == "naam":
            # "mr. drs. J. Jansen", "prof. dr. ir. A.B. de Groot": every title in front goes.
            title = None
            while True:
                more = _TITLES.match(text[start:end])
                if not more:
                    break
                title = more
                start += more.end()
            # "El Amrani aan de": Deduce sometimes reads on into the next words.
            sentence = _SENTENCE_END.search(text[start:end])
            if sentence:
                end = start + sentence.start()
            tail = _LOWER_TAIL.search(text[start:end])
            if tail and tail.start() > 0:
                end = start + tail.start()
            if _place_phrase(text, start, end) or _ORGANISATION.match(text, start, end):
                continue
            if text[start:end].lower() in _PROVINCES and not title and not _ADDRESSED.search(text[:start]) and not _INITIALS.search(text[:start]):
                continue
            # "uit den Bogaard", "Ait Ben Haddou", "Sanne V.": parts of a name that Deduce leaves out.
            before = _PARTICLE_BEFORE.search(text[:start]) if _STARTS_WITH_PARTICLE.match(text, start, end) else None
            if before:
                start = before.start()
            after = _NAME_MORE.match(text, end)
            if after:
                end = after.end()
            # Deduce leaves out "O'" and initials that stand before a first name in brackets.
            prefix = _NAME_PREFIX.search(text[:start])
            if prefix:
                start = prefix.start()
            initials = _INITIALS_BEFORE.search(text[:start])
            if initials:
                hits.append((initials.start(1), initials.end(1), kind))
        if kind == "adres" and text[end - 1:end].isdigit():
            suffix = _HOUSE_SUFFIX.match(text, end)
            if suffix:
                end = suffix.end()
        hits.append((start, end, kind))
    return hits


def _hits(text: str) -> list[tuple[int, int, str]]:
    hits = []
    if text.strip():
        hits = _deduce_hits(text)
        # Names in capitals (letterheads, e-mail headers) are not in the name lists.
        titled = _title_cased(text)
        if titled is not None:
            for start, end, kind in _deduce_hits(titled):
                # Only a name that is written in capitals as a whole; abbreviations around it are not part of it.
                words = list(_CAPS_WORD.finditer(text, start, end))
                while words and words[-1].group() in _ABBREVIATIONS:
                    words.pop()
                while words and words[0].group() in _ABBREVIATIONS and text[words[0].end():words[0].end() + 1] == ":":
                    words.pop(0)
                if kind == "naam" and words and all(word.group().isupper() for word in words):
                    hits.append((words[0].start(), words[-1].end(), kind))
                # "MOLENWEG 14" on an envelope or in a letterhead.
                elif kind == "adres" and words and all(word.group().isupper() for word in words) and any(ch.isdigit() for ch in text[start:end]):
                    hits.append((start, end, kind))
    for m in _IBAN.finditer(text):
        # The pattern may run into a following short word; drop groups from the end until the number is valid.
        value = m.group()
        while value and not _iban_valid(value) and " " in value:
            value = value.rsplit(" ", 1)[0]
        if _iban_valid(value):
            hits.append((m.start(), m.start() + len(value), "iban"))
    hits += [(m.start(), m.end(), "iban") for m in _IBAN_LOOSE.finditer(text)]
    hits += [(m.start(), m.end(), "email") for m in _EMAIL.finditer(text)]
    hits += [(m.start(), m.end(), "email") for m in _EMAIL_AT.finditer(text)]
    hits += [(m.start(), m.end(), "naam") for m in _MENTION.finditer(text) if len(m.group()) > 3]
    names = {start for start, _, kind in hits if kind == "naam"} | {end for _, end, kind in hits if kind == "naam"}
    for m in _REVERSED.finditer(text):
        # A given name alone is only proof when it was recognised as a name itself.
        if m.group(2) or m.group(4) or m.group(5) or m.start(3) in names or m.end(3) in names:
            hits.append((m.start(1), m.end(), "naam"))
    hits += [(m.start(), m.end(), "kenteken") for m in _PLATE.finditer(text)]
    hits += [(m.start(1), m.end(1), "geboortedatum") for m in _BIRTH.finditer(text)]
    hits += [(m.start(), m.end(), "telefoon") for m in _PHONE.finditer(text) if _phone_length(m.group())]
    hits += [(m.start(1), m.end(1), "bsn") for m in _BSN.finditer(text) if _eleven(m.group(1))]
    hits += [(m.start(1), m.end(1), "nummer") for m in _NUMBER.finditer(text) if 4 <= len(m.group(1)) <= 16]
    hits += [(m.start(1), m.end(1), "kenteken") for m in _PLATE_PLAIN.finditer(text) if _PLATE_SHAPE.fullmatch(m.group(1))]
    return hits


# pdfwork writes a word broken with a hyphen at the end of a line as a soft hyphen.
_BREAK = re.compile(r"[ \t]*(?:(-?)[ \t]*\r?\n|(\u00ad))[ \t]*")
_LINE_END = re.compile(r"[\n\u00ad]")


def _joined(text: str, hyphens: bool) -> tuple[str, list[int]] | None:
    """The text with line breaks written as one space (or, for a word broken
    with a hyphen, as nothing), and for every character its place in `text`."""
    if "\n" not in text and "\u00ad" not in text:
        return None
    parts, places, at = [], [], 0
    for match in _BREAK.finditer(text):
        parts.append(text[at:match.start()])
        places.extend(range(at, match.start()))
        soft = match.group(2) is not None
        hyphen = soft or bool(match.group(1))
        if hyphens and hyphen and match.start() > 0 and text[match.start() - 1].isalpha() and text[match.end():match.end() + 1].islower():
            pass
        else:
            filler = "-" if soft else (match.group(1) or "") + " "
            parts.append(filler)
            places.extend([match.start()] * len(filler))
        at = match.end()
    parts.append(text[at:])
    places.extend(range(at, len(text)))
    return "".join(parts), places


def detect(text: str) -> list[dict]:
    """Proposals in `text`: [{start, end, kind}], sorted and without overlap."""
    hits = _hits(text)
    # Where Deduce already saw a complete name or address at the end of a line, the next line is something else (a job title under a signature).
    complete = {end for _, end, kind in hits if kind in ("naam", "adres")}
    begun = {start for start, _, kind in hits if kind in ("naam", "adres")}
    # A name, number or address that continues on the next line.
    for hyphens in (False, True):
        joined = _joined(text, hyphens)
        if joined:
            variant, places = joined
            for start, end, kind in _hits(variant):
                if end <= start:
                    continue
                start, end = places[start], places[end - 1] + 1
                broken = _LINE_END.search(text, start, end)
                if not broken:
                    continue
                at = broken.start()
                separate = broken.group() == "\n" and kind in ("naam", "adres") and (
                    any(start < stop <= at and not text[stop:at].strip() for stop in complete)
                    or any(at < first < end and not text[at:first].strip() for first in begun))
                if not separate:
                    hits.append((start, end, kind))
    # Initials directly before a name belong to it.
    for index, (start, end, kind) in enumerate(hits):
        if kind == "naam":
            initials = _INITIALS.search(text[:start])
            if initials and initials.group().strip(". ") not in _ABBREVIATIONS:
                hits[index] = (initials.start(), end, kind)
    # "GH-123-K" above "Klantnummer": a name cannot begin halfway a plate or a number.
    fixed = [(start, end) for start, end, kind in hits if kind not in ("naam", "adres")]
    hits = [hit for hit in hits if not (hit[2] == "naam" and any(start < hit[0] < end < hit[1] for start, end in fixed))]
    result, taken = [], []
    # Longest first, so a pattern inside a longer hit does not split it.
    for start, end, kind in sorted(hits, key=lambda hit: (hit[0] - hit[1], hit[0])):
        while start < end and text[start].isspace():
            start += 1
        while end > start and (text[end - 1].isspace() or text[end - 1] in ",;:"):
            end -= 1
        if end - start < 2 or any(start < b and end > a for a, b in taken):
            continue
        taken.append((start, end))
        result.append({"start": start, "end": end, "kind": kind})
    return sorted(result, key=lambda hit: hit["start"])


_lock_run = threading.Lock()


def warm() -> None:
    detect("De heer J. Jansen woont aan de Dorpsstraat 1.")
