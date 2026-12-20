"""Uitwijkmodel in LiteLLM (litellm/govchat_uitwijkmodel.py, docs/uitwijkmodel.md).

De test bootst een storing na: het gevraagde model geeft een limietfout, en een
kleine router die werkt zoals LiteLLM (eerst het model, dan de meegegeven
``fallbacks``) beantwoordt het verzoek. Zo is te zien dat het uitwijkmodel
alleen wordt gebruikt als het is ingesteld, en dat dat wordt vastgelegd voor de
statuspagina. De echte LiteLLM-proxy draait in scripts/proef-uitwijkmodel.py.
"""

import asyncio
import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("govchat_uitwijkmodel", ROOT / "litellm" / "govchat_uitwijkmodel.py")
uitwijk = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(uitwijk)


class Limiet(Exception):
    status_code = 429


class NagebootsteRouter:
    """Doet wat de LiteLLM-router doet met ``fallbacks``: eerst het gevraagde model, dan de uitwijkmodellen op volgorde."""

    def __init__(self, kapot):
        self.kapot = set(kapot)
        self.aanroepen = []

    def antwoord(self, data, callback):
        modellen = [data["model"], *data.get("fallbacks", [])]
        for model in modellen:
            pogingen = 1 + (data.get("num_retries", 0) if model == data["model"] else 0)
            for _ in range(pogingen):
                self.aanroepen.append(model)
                if model in self.kapot:
                    continue
                metadata = dict(data.get("metadata") or {}, model_group=model)
                kwargs = {"model": model, "litellm_params": {"metadata": metadata}}
                asyncio.run(callback.async_log_success_event(kwargs, {"model": model}, None, None))
                return model
        raise Limiet("limiet bereikt")


class UitwijkmodelTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def callback(self, env=None):
        return uitwijk.Uitwijkmodel(env=env or {}, directory=str(self.root), now=lambda: 1797638400.0)

    def verzoek(self, callback, model="govchat-default", call_type="acompletion"):
        data = {"model": model, "messages": [{"role": "user", "content": "Verzonnen vraag"}], "metadata": {}}
        return asyncio.run(callback.async_pre_call_hook(None, None, data, call_type))

    def gebruik(self):
        events = []
        for file in (self.root / "gebruik").glob("gebruik-*.json"):
            events += json.loads(file.read_text(encoding="utf-8"))["events"]
        return events

    def publiceer(self, overrides):
        folder = self.root / "instellingen"
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "uitwijkmodel.json").write_text(json.dumps({"version": 1, "overrides": overrides}), encoding="utf-8")

    def test_zonder_instelling_geen_uitwijkmodel_en_de_storing_blijft_zichtbaar(self):
        callback = self.callback()
        data = self.verzoek(callback)
        self.assertNotIn("fallbacks", data)
        self.assertNotIn("num_retries", data)
        router = NagebootsteRouter(kapot={"govchat-default"})
        with self.assertRaises(Limiet):
            router.antwoord(data, callback)
        self.assertEqual(router.aanroepen, ["govchat-default"])
        self.assertEqual(self.gebruik(), [])

    def test_storing_met_instelling_uit_de_omgeving_gaat_naar_het_uitwijkmodel(self):
        callback = self.callback({"LITELLM_FALLBACKS": "govchat-default=govchat-uitwijk", "LITELLM_FALLBACK_RETRIES": "1"})
        data = self.verzoek(callback)
        self.assertEqual(data["fallbacks"], ["govchat-uitwijk"])
        self.assertEqual(data["num_retries"], 1)
        router = NagebootsteRouter(kapot={"govchat-default"})
        self.assertEqual(router.antwoord(data, callback), "govchat-uitwijk")
        self.assertEqual(router.aanroepen, ["govchat-default", "govchat-default", "govchat-uitwijk"])
        self.assertEqual(self.gebruik(), [{"tijd": "2026-12-19T00:00:00Z", "van": "govchat-default", "naar": "govchat-uitwijk"}])

    def test_zonder_storing_blijft_het_gevraagde_model_en_wordt_niets_vastgelegd(self):
        callback = self.callback({"LITELLM_FALLBACKS": "govchat-default=govchat-uitwijk"})
        router = NagebootsteRouter(kapot=set())
        self.assertEqual(router.antwoord(self.verzoek(callback), callback), "govchat-default")
        self.assertEqual(self.gebruik(), [])

    def test_alleen_modellen_met_een_uitwijkmodel_krijgen_er_een(self):
        callback = self.callback({"LITELLM_FALLBACKS": "govchat-default=govchat-uitwijk"})
        self.assertNotIn("fallbacks", self.verzoek(callback, model="govchat-terra"))

    def test_embeddings_en_spraak_wijken_nooit_uit(self):
        callback = self.callback({"LITELLM_FALLBACKS": "govchat-embedding=ander-embedding; gpt-4o-transcribe=stt-next"})
        self.assertNotIn("fallbacks", self.verzoek(callback, model="govchat-embedding", call_type="aembedding"))
        self.assertNotIn("fallbacks", self.verzoek(callback, model="gpt-4o-transcribe", call_type="atranscription"))

    def test_keuze_uit_het_paneel_gaat_voor_en_werkt_zonder_herstart(self):
        callback = self.callback({"LITELLM_FALLBACKS": "govchat-default=govchat-uitwijk"})
        self.assertEqual(self.verzoek(callback)["fallbacks"], ["govchat-uitwijk"])
        self.publiceer({"fallbacks": {"govchat-default": ["reserve-a", "reserve-b"]}, "retries": 0})
        data = self.verzoek(callback)
        self.assertEqual(data["fallbacks"], ["reserve-a", "reserve-b"])
        self.assertEqual(data["num_retries"], 0)
        # Het paneel kan het uitwijken ook bewust uitzetten, ondanks de omgeving.
        self.publiceer({"fallbacks": {}})
        os.utime(self.root / "instellingen" / "uitwijkmodel.json", ns=(1, 1))
        self.assertNotIn("fallbacks", self.verzoek(callback))

    def test_kapotte_keuze_uit_het_paneel_zet_uitwijken_uit(self):
        callback = self.callback({"LITELLM_FALLBACKS": "govchat-default=govchat-uitwijk"})
        folder = self.root / "instellingen"
        folder.mkdir(parents=True)
        (folder / "uitwijkmodel.json").write_text("{kapot", encoding="utf-8")
        self.assertNotIn("fallbacks", self.verzoek(callback))

    def test_ongeldige_omgevingswaarde_zet_uitwijken_uit(self):
        for waarde in ("govchat-default", "govchat-default=govchat-default", "a b=c", "x=" + ",".join(f"m{i}" for i in range(6))):
            with self.subTest(waarde=waarde):
                self.assertNotIn("fallbacks", self.verzoek(self.callback({"LITELLM_FALLBACKS": waarde})))

    def test_eigen_fallbacks_van_de_aanroeper_blijven_staan(self):
        callback = self.callback({"LITELLM_FALLBACKS": "govchat-default=govchat-uitwijk"})
        data = {"model": "govchat-default", "fallbacks": ["eigen-keuze"], "metadata": {}}
        data = asyncio.run(callback.async_pre_call_hook(None, None, data, "acompletion"))
        self.assertEqual(data["fallbacks"], ["eigen-keuze"])

    def test_vorm_van_de_instelling(self):
        self.assertEqual(uitwijk.parse_fallbacks("a=b, c; d=e\nf=g"), {"a": ["b", "c"], "d": ["e"], "f": ["g"]})
        self.assertEqual(uitwijk.parse_fallbacks(""), {})
        self.assertEqual(uitwijk.parse_fallbacks({"azure/gpt-5.4": ["gpt-5.4-eu"]}), {"azure/gpt-5.4": ["gpt-5.4-eu"]})
        for fout in ("a", "a=", "a=a", "a=b; a=c", "<script>=b"):
            with self.subTest(fout=fout), self.assertRaises(uitwijk.SettingError):
                uitwijk.parse_fallbacks(fout)
        self.assertEqual(uitwijk.parse_retries(""), 2)
        for fout in ("-1", "6", "twee", True):
            with self.subTest(fout=fout), self.assertRaises(uitwijk.SettingError):
                uitwijk.parse_retries(fout)

    def test_vastgelegd_gebruik_bevat_geen_inhoud_en_blijft_klein(self):
        callback = self.callback({"LITELLM_FALLBACKS": "govchat-default=govchat-uitwijk"})
        for _ in range(uitwijk.USAGE_KEEP_EVENTS + 5):
            callback.record("govchat-default", "govchat-uitwijk")
        events = self.gebruik()
        self.assertEqual(len(events), uitwijk.USAGE_KEEP_EVENTS)
        self.assertEqual(set(events[0]), {"tijd", "van", "naar"})
        self.assertNotIn("Verzonnen", "".join(p.read_text() for p in (self.root / "gebruik").iterdir()))

    def test_config_laadt_de_callback(self):
        config = (ROOT / "litellm" / "config.yaml").read_text(encoding="utf-8")
        self.assertIn('callbacks: ["govchat_uitwijkmodel.proxy_handler_instance"]', config)
        self.assertNotIn("\n  fallbacks:", config)
        compose = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
        self.assertIn("./litellm/govchat_uitwijkmodel.py:/app/govchat_uitwijkmodel.py:ro", compose)


if __name__ == "__main__":
    unittest.main()
