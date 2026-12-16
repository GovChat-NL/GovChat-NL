"""Referentiecodes bij foutmeldingen: de proxy maakt ze, het zoekscript vindt ze terug.

De proxy geeft elk verzoek een code van tien tekens, stuurt die als
X-Request-Id naar de diensten en terug naar de browser, en schrijft hem in de
toegangslog. Een code van de client mag nooit worden overgenomen.
"""
import datetime as dt
import importlib.util
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
CONF = (ROOT / "nginx" / "librechat-overlay.conf").read_text(encoding="utf-8")
spec = importlib.util.spec_from_file_location("referentie_zoeken", ROOT / "scripts" / "referentie-zoeken.py")
zoeken = importlib.util.module_from_spec(spec)
spec.loader.exec_module(zoeken)


def blocks(text):
    """Elk blok (server of location) met alleen zijn eigen regels, zonder geneste blokken."""
    found, stack = [], []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.endswith("{"):
            stack.append([stripped])
        elif stripped == "}" and stack:
            found.append(stack.pop())
        elif stack:
            stack[-1].append(stripped)
    return found


class ProxyTest(unittest.TestCase):
    def test_code_comes_from_nginx_request_id_only(self):
        self.assertRegex(CONF, r'map \$request_id \$govchat_reference \{\n\s+"~\^\(\?<govchat_reference_prefix>\[0-9a-f\]\{10\}\)" \$govchat_reference_prefix;')
        self.assertNotIn("$http_x_request_id", CONF)

    def test_every_proxied_location_forwards_the_code(self):
        for block in blocks(CONF):
            if any(line.startswith("proxy_pass ") for line in block):
                self.assertIn("proxy_set_header X-Request-Id $govchat_reference;", block, block[0])

    def test_every_block_with_own_headers_returns_the_code(self):
        # add_header wordt niet geërfd zodra een blok zelf add_header gebruikt.
        for block in blocks(CONF):
            if any(line.startswith("add_header ") for line in block):
                self.assertIn("add_header X-Request-Id $govchat_reference always;", block, block[0])

    def test_access_log_has_the_code_and_no_query_string(self):
        log_format = re.search(r"log_format govchat_reference (.*?);", CONF, re.S).group(1)
        self.assertIn("ref=$govchat_reference", log_format)
        self.assertIn("$uri", log_format)
        for leaky in ("$request ", "$request_uri", "$args", "$query_string", "$http_referer", "$http_user_agent", "$http_cookie"):
            self.assertNotIn(leaky, log_format)
        self.assertIn("access_log /var/log/nginx/access.log govchat_reference;", CONF)


class SearchScriptTest(unittest.TestCase):
    def test_normalizes_what_users_type(self):
        self.assertEqual(zoeken.normalize(" 3F9A-1C07-BE "), "3f9a1c07be")
        self.assertEqual(zoeken.normalize("Referentiecode: 3f9a1c07be"), "3f9a1c07be")
        self.assertEqual(zoeken.normalize("3f9a1c07b"), "")
        self.assertEqual(zoeken.normalize("$(rm -rf /)"), "")

    def test_parses_compose_lines_and_finds_the_code(self):
        line = 'librechat-proxy  | 2026-12-16T14:30:12.123456789Z 10.0.0.1 [2026-12-16T14:30:12+00:00] "POST /api/agents/chat/x HTTP/1.1" 502 157 12.500 ref=3f9a1c07be'
        service, when, message = zoeken.parse(line)
        self.assertEqual(service, "librechat-proxy")
        self.assertEqual(when, dt.datetime(2026, 12, 16, 14, 30, 12, tzinfo=dt.timezone.utc))
        self.assertTrue(zoeken.mentions(message, "3f9a1c07be"))
        self.assertFalse(zoeken.mentions(message, "3f9a1c07bf"))
        self.assertTrue(zoeken.mentions("[ref 3f9a1c07be] POST /api/vertaler/jobs 503", "3f9a1c07be"))
        start, end = zoeken.window([(service, when, message)])
        self.assertEqual(end - start, dt.timedelta(seconds=12.5) + 2 * zoeken.MARGIN)

    def test_hides_conversation_content_addresses_and_tokens(self):
        self.assertEqual(zoeken.safe('error {"messages":[{"content":"geheim"}]}'), "[regel weggelaten: kan gespreksinhoud bevatten]")
        self.assertNotIn("jan@example.org", zoeken.safe("warn: user jan@example.org timed out"))
        self.assertNotIn("abcdefghijklmnop", zoeken.safe("error Bearer abcdefghijklmnop"))
        self.assertLessEqual(len(zoeken.safe("error " + "x" * 1000)), zoeken.MAX_LINE)

    def test_only_problems_from_other_services(self):
        self.assertTrue(zoeken.PROBLEM.search("Error: connect ECONNREFUSED litellm:4000"))
        self.assertTrue(zoeken.PROBLEM.search("HTTP 502 from upstream"))
        self.assertFalse(zoeken.PROBLEM.search("info: request handled in 120ms"))


if __name__ == "__main__":
    unittest.main()
