"""Uitwijkmodel voor LiteLLM in GovChat-NL (zie docs/uitwijkmodel.md).

Dit bestand draait in de LiteLLM-container als callback (config.yaml →
litellm_settings.callbacks). Het doet twee dingen:

1. Vóór een chatverzoek: staat er voor het gevraagde model een uitwijkmodel
   ingesteld, dan krijgt het verzoek de LiteLLM-parameters ``fallbacks`` en
   ``num_retries`` mee. LiteLLM probeert dan eerst het gevraagde model (met
   nieuwe pogingen en cooldown zoals altijd) en gaat pas bij een storing of
   limiet naar het uitwijkmodel.
2. Na een geslaagd antwoord: kwam het antwoord van een ander model dan
   gevraagd, dan schrijft het dat op (tijd, van, naar; nooit inhoud), zodat
   de statuspagina van het beheerpaneel het kan tonen.

Zonder instelling doet dit bestand niets: er gaat dan nooit ongemerkt een
verzoek naar een ander model.

Voorrang van instellingen, zoals overal in GovChat: keuze in het beheerpaneel
(gepubliceerd in ``<map>/instellingen/uitwijkmodel.json``) → omgevings-
variabelen ``LITELLM_FALLBACKS`` en ``LITELLM_FALLBACK_RETRIES`` → standaard
(geen uitwijkmodel). Het bestand wordt bij elk verzoek op wijzigingstijd
gecontroleerd, dus een keuze in het paneel werkt zonder herstart.
"""

from __future__ import annotations

import json
import os
import re
import socket
import tempfile
import time
from datetime import datetime, timedelta, timezone

try:  # In de LiteLLM-container; de tests laden dit bestand ook zonder LiteLLM.
    from litellm.integrations.custom_logger import CustomLogger
except ImportError:  # pragma: no cover - alleen buiten LiteLLM
    class CustomLogger:  # type: ignore[no-redef]
        pass


MODEL_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$")
MAX_SOURCES = 50
MAX_TARGETS = 5
MIN_RETRIES, MAX_RETRIES, DEFAULT_RETRIES = 0, 5, 2
SETTINGS_FILE = "uitwijkmodel.json"
USAGE_KEEP_DAYS = 7
USAGE_KEEP_EVENTS = 500
METADATA_KEY = "govchat_uitwijk_gevraagd"

# Alleen tekstverzoeken. Embeddings bewust niet: een ander embeddingmodel
# levert vectoren die niet passen bij de bestaande kennisbank.
CHAT_CALL_TYPES = frozenset({
    "completion", "acompletion", "text_completion", "atext_completion",
    "responses", "aresponses", "anthropic_messages", "aanthropic_messages",
})


class SettingError(ValueError):
    pass


def parse_fallbacks(value):
    """``bron=doel1,doel2; bron2=doel3`` of een object ``{bron: [doelen]}``."""
    if value is None:
        return {}
    if isinstance(value, dict):
        pairs = list(value.items())
    else:
        text = str(value).strip()
        if not text:
            return {}
        pairs = []
        for part in re.split(r"[;\n]+", text):
            part = part.strip()
            if not part:
                continue
            if "=" not in part:
                raise SettingError(f'"{part[:60]}" mist een "="; gebruik model=uitwijkmodel')
            source, targets = part.split("=", 1)
            pairs.append((source, targets))
    if len(pairs) > MAX_SOURCES:
        raise SettingError(f"hoogstens {MAX_SOURCES} modellen met een uitwijkmodel")
    result = {}
    for source, targets in pairs:
        source = str(source).strip()
        if not MODEL_NAME.match(source):
            raise SettingError(f'"{source[:60]}" is geen geldige modelnaam')
        if source in result:
            raise SettingError(f"{source} staat er twee keer in")
        items = targets if isinstance(targets, list) else re.split(r"[,\s]+", str(targets))
        clean = []
        for target in items:
            target = str(target).strip()
            if not target:
                continue
            if not MODEL_NAME.match(target):
                raise SettingError(f'"{target[:60]}" is geen geldige modelnaam')
            if target == source:
                raise SettingError(f"{source} kan niet naar zichzelf uitwijken")
            if target not in clean:
                clean.append(target)
        if not clean:
            raise SettingError(f"geef voor {source} minstens één uitwijkmodel")
        if len(clean) > MAX_TARGETS:
            raise SettingError(f"hoogstens {MAX_TARGETS} uitwijkmodellen voor {source}")
        result[source] = clean
    return result


def parse_retries(value):
    if value is None or (isinstance(value, str) and not value.strip()):
        return DEFAULT_RETRIES
    try:
        number = int(str(value).strip()) if not isinstance(value, int) or isinstance(value, bool) else value
    except ValueError:
        raise SettingError(f"moet een heel getal van {MIN_RETRIES} tot en met {MAX_RETRIES} zijn") from None
    if isinstance(value, bool) or number < MIN_RETRIES or number > MAX_RETRIES:
        raise SettingError(f"moet een heel getal van {MIN_RETRIES} tot en met {MAX_RETRIES} zijn")
    return number


def _log(message):
    print(f"[govchat-uitwijkmodel] {message}", flush=True)


class Uitwijkmodel(CustomLogger):
    def __init__(self, env=None, directory=None, now=None):
        super().__init__()
        self.env = os.environ if env is None else env
        root = directory or self.env.get("GOVCHAT_UITWIJKMODEL_DIR", "/govchat-uitwijkmodel")
        self.settings_file = os.path.join(root, "instellingen", SETTINGS_FILE)
        self.usage_dir = os.path.join(root, "gebruik")
        self.usage_file = os.path.join(self.usage_dir, f"gebruik-{socket.gethostname()}-{os.getpid()}.json")
        self.now = now or time.time
        self._stamp = None
        self._settings = None
        self._env_settings = self._from_environment()

    # -- instellingen ---------------------------------------------------------

    def _from_environment(self):
        try:
            fallbacks = parse_fallbacks(self.env.get("LITELLM_FALLBACKS", ""))
        except SettingError as error:
            # Een ongeldige waarde zet het uitwijken uit; liever geen uitwijkmodel
            # dan een verzoek naar een model dat niemand bedoelde.
            _log(f"LITELLM_FALLBACKS genegeerd: {error}")
            fallbacks = {}
        try:
            retries = parse_retries(self.env.get("LITELLM_FALLBACK_RETRIES", ""))
        except SettingError as error:
            _log(f"LITELLM_FALLBACK_RETRIES genegeerd: {error}")
            retries = DEFAULT_RETRIES
        return {"fallbacks": fallbacks, "retries": retries}

    def settings(self):
        try:
            stat = os.stat(self.settings_file)
            stamp = (stat.st_mtime_ns, stat.st_size)
        except OSError:
            stamp = None
        if stamp == self._stamp and self._settings is not None:
            return self._settings
        settings = dict(self._env_settings)
        if stamp is not None:
            try:
                with open(self.settings_file, encoding="utf-8") as handle:
                    stored = json.load(handle)
                if not isinstance(stored, dict) or stored.get("version") != 1 or not isinstance(stored.get("overrides"), dict):
                    raise SettingError("onbekende opbouw")
                overrides = stored["overrides"]
                if "fallbacks" in overrides:
                    settings["fallbacks"] = parse_fallbacks(overrides["fallbacks"])
                if "retries" in overrides:
                    settings["retries"] = parse_retries(overrides["retries"])
            except (OSError, ValueError) as error:
                # Kapotte keuze uit het paneel: niet uitwijken.
                _log(f"keuze uit het beheerpaneel onleesbaar, uitwijken staat uit: {error}")
                settings = {"fallbacks": {}, "retries": DEFAULT_RETRIES}
        self._stamp, self._settings = stamp, settings
        return settings

    # -- vóór het verzoek -----------------------------------------------------

    def apply(self, data, call_type):
        if call_type not in CHAT_CALL_TYPES or not isinstance(data, dict):
            return data
        model = data.get("model")
        if not isinstance(model, str):
            return data
        settings = self.settings()
        targets = settings["fallbacks"].get(model)
        if not targets:
            return data
        # Een aanroeper die zelf uitwijkmodellen meegeeft, houdt die.
        if not data.get("fallbacks"):
            data["fallbacks"] = list(targets)
            data["num_retries"] = settings["retries"]
        for key in ("metadata", "litellm_metadata"):
            if isinstance(data.get(key), dict):
                data[key][METADATA_KEY] = model
        if not isinstance(data.get("metadata"), dict) and not isinstance(data.get("litellm_metadata"), dict):
            data["metadata"] = {METADATA_KEY: model}
        return data

    async def async_pre_call_hook(self, user_api_key_dict, cache, data, call_type):
        try:
            return self.apply(data, call_type)
        except Exception as error:  # nooit een verzoek laten mislukken door deze callback
            _log(f"uitwijkmodel niet toegepast: {type(error).__name__}")
            return data

    # -- na het antwoord ------------------------------------------------------

    @staticmethod
    def _served(kwargs):
        params = kwargs.get("litellm_params") or {}
        for metadata in (params.get("metadata"), params.get("litellm_metadata"), kwargs.get("metadata")):
            if isinstance(metadata, dict) and metadata.get(METADATA_KEY):
                return metadata.get(METADATA_KEY), metadata.get("model_group")
        return None, None

    def record(self, requested, served):
        when = datetime.fromtimestamp(self.now(), tz=timezone.utc)
        cutoff = when - timedelta(days=USAGE_KEEP_DAYS)
        events = []
        try:
            with open(self.usage_file, encoding="utf-8") as handle:
                stored = json.load(handle)
            events = [e for e in stored.get("events", []) if isinstance(e, dict) and str(e.get("tijd", "")) >= cutoff.strftime("%Y-%m-%dT%H:%M:%SZ")]
        except (OSError, ValueError, AttributeError):
            events = []
        events.append({"tijd": when.strftime("%Y-%m-%dT%H:%M:%SZ"), "van": requested, "naar": served})
        events = events[-USAGE_KEEP_EVENTS:]
        os.makedirs(self.usage_dir, exist_ok=True)
        # mkstemp maakt het bestand met rechten 0600. Het beheerpaneel leest het als root,
        # zowel in Compose als in de Helm-chart; ruimere rechten zijn niet nodig.
        handle, temporary = tempfile.mkstemp(prefix=".gebruik-", suffix=".tmp", dir=self.usage_dir)
        try:
            with os.fdopen(handle, "w", encoding="utf-8") as out:
                json.dump({"version": 1, "events": events}, out)
            os.replace(temporary, self.usage_file)
        finally:
            if os.path.exists(temporary):
                os.remove(temporary)

    async def async_log_success_event(self, kwargs, response_obj, start_time, end_time):
        try:
            requested, served = self._served(kwargs)
            if requested and served and served != requested:
                _log(f"uitgeweken van {requested} naar {served}")
                self.record(requested, served)
        except Exception as error:
            _log(f"gebruik van het uitwijkmodel niet vastgelegd: {type(error).__name__}")


proxy_handler_instance = Uitwijkmodel()
