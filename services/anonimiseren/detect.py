"""Detection of personal data in Dutch text, fully local.

Names, addresses, phone numbers, e-mail addresses and citizen service numbers
come from Deduce (rules and Dutch name lists, no language model). A few
patterns that Deduce does not cover are added here. Every hit is a proposal:
a person decides in the app what is actually redacted.
"""
from __future__ import annotations

import re
import threading

KINDS = ("naam", "adres", "telefoon", "email", "bsn", "iban", "kenteken", "geboortedatum")
_DEDUCE_KINDS = {"persoon": "naam", "locatie": "adres", "telefoonnummer": "telefoon", "emailadres": "email", "bsn": "bsn"}
# Medical and noisy annotators of Deduce that do not fit government documents.
_DISABLED = {"dates", "ages", "institutions", "urls", "placename", "patient_name", "eponymous_disease", "identifier"}
_TITLES = re.compile(r"^(?:de\s+heer|de\s+heren|dhr\.?|heer|mevrouw|mevr\.?|mw\.?|mr\.?|drs\.?|dr\.?|ir\.?|ing\.?|prof\.?|gedeputeerde|wethouder|burgemeester|commissaris|minister|staatssecretaris|raadslid|statenlid|griffier)\s+", re.IGNORECASE)

_IBAN = re.compile(r"(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?(?![A-Za-z0-9])")
_PLATE = re.compile(
    r"(?<![A-Za-z0-9-])(?:[A-Z]{2}-\d{2}-\d{2}|\d{2}-\d{2}-[A-Z]{2}|\d{2}-[A-Z]{2}-\d{2}|[A-Z]{2}-\d{2}-[A-Z]{2}|[A-Z]{2}-[A-Z]{2}-\d{2}|\d{2}-[A-Z]{2}-[A-Z]{2}"
    r"|\d{2}-[A-Z]{3}-\d|\d-[A-Z]{3}-\d{2}|[A-Z]{2}-\d{3}-[A-Z]|[A-Z]-\d{3}-[A-Z]{2}|[A-Z]{3}-\d{2}-[A-Z]|[A-Z]-\d{2}-[A-Z]{3}|\d-[A-Z]{2}-\d{3}|\d{3}-[A-Z]{2}-\d)(?![A-Za-z0-9-])"
)
_MONTHS = "januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december|jan|feb|mrt|apr|jun|jul|aug|sep|sept|okt|nov|dec"
_BIRTH = re.compile(
    r"(?:geboren(?:\s+op)?|geboortedatum|geb\.(?:\s*datum)?)\s*:?\s*(\d{1,2}[-/. ]\d{1,2}[-/. ]\d{2,4}|\d{1,2}\s+(?:" + _MONTHS + r")\.?\s+\d{4})",
    re.IGNORECASE,
)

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
    moved = compact[4:] + compact[:4]
    return int("".join(str(int(ch, 36)) for ch in moved)) % 97 == 1


def detect(text: str) -> list[dict]:
    """Proposals in `text`: [{start, end, kind}], sorted and without overlap."""
    hits = []
    if text.strip():
        # Deduce is not safe for concurrent use.
        with _lock_run:
            document = _engine().deidentify(text, disabled=_DISABLED)
        for annotation in document.annotations:
            kind = _DEDUCE_KINDS.get(annotation.tag)
            if not kind:
                continue
            start, end = annotation.start_char, annotation.end_char
            if kind == "naam":
                title = _TITLES.match(text[start:end])
                if title:
                    start += title.end()
            hits.append((start, end, kind))
    hits += [(m.start(), m.end(), "iban") for m in _IBAN.finditer(text) if _iban_valid(m.group())]
    hits += [(m.start(), m.end(), "email") for m in _EMAIL.finditer(text)]
    hits += [(m.start(), m.end(), "kenteken") for m in _PLATE.finditer(text)]
    hits += [(m.start(1), m.end(1), "geboortedatum") for m in _BIRTH.finditer(text)]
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
