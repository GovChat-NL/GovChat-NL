"""De proxy laat een chatvraag controleren op de limiet per gebruiker en groep.

Zie docs/limieten.md. De controle mag de chat nooit stilleggen: bij een storing
in GovChat Admin gaat de vraag gewoon door. Volgen en afbreken van een antwoord
vallen er niet onder, en de interne adressen zijn van buiten niet bereikbaar.
"""
import pathlib
import re
import unittest

CONF = (pathlib.Path(__file__).resolve().parents[1] / "nginx" / "librechat-overlay.conf").read_text(encoding="utf-8")
CHAT = re.search(r'\n  location ~ "(\^/api/\(\?:agents/chat[^"]+)" \{\n(.*?)\n  \}\n', CONF, re.S)


def location(pattern):
    match = re.search(r"\n  location " + re.escape(pattern) + r" \{\n(.*?)\n  \}\n", CONF, re.S)
    if not match:
        raise AssertionError(f"location {pattern} ontbreekt")
    return match.group(1)


class LimietenProxyTest(unittest.TestCase):
    def test_only_sending_a_question_is_checked(self):
        self.assertIsNotNone(CHAT, "de location voor chatvragen ontbreekt")
        pattern = re.compile(CHAT.group(1))
        for path in ("/api/agents/chat", "/api/agents/chat/govchat-orchestrator", "/api/ask/custom", "/api/edit/custom", "/api/assistants/chat"):
            self.assertTrue(pattern.search(path), path)
        for path in ("/api/agents/chat/stream/abc", "/api/agents/chat/abort", "/api/agents/chat/status/abc", "/api/agents/chat/active",
                     "/api/agents/chat/a/b", "/api/agents", "/api/messages/abc", "/api/asking", "/api/user"):
            self.assertFalse(pattern.search(path), path)

    def test_refusal_and_outage_take_different_routes(self):
        body = CHAT.group(2)
        self.assertIn("auth_request /_internal/limit-check;", body)
        self.assertIn("error_page 403 = @govchat_limit_reached;", body)
        # nginx maakt van elk ander antwoord van de controle (storing, time-out) een 500.
        self.assertIn("error_page 500 = @govchat_chat_unchecked;", body)
        self.assertIn("proxy_pass http://librechat_upstream;", body)
        self.assertNotIn("proxy_intercept_errors", body, "een 403 of 500 van LibreChat zelf blijft van LibreChat")

    def test_outage_route_passes_the_question_on_like_the_checked_one(self):
        unchecked = location("@govchat_chat_unchecked")
        checked = [line for line in CHAT.group(2).splitlines() if "auth_request" not in line and "error_page" not in line and "limit_req" not in line]
        self.assertEqual([line.strip() for line in unchecked.splitlines()], [line.strip() for line in checked])

    def test_check_is_internal_and_sends_no_question_text(self):
        body = location("= /_internal/limit-check")
        self.assertRegex(body, r"^\s*internal;")
        self.assertIn("proxy_pass http://$govchat_admin_upstream/api/internal/limits/chat;", body)
        self.assertIn("proxy_pass_request_body off;", body)
        self.assertIn('proxy_set_header Content-Length "";', body)
        self.assertIn("proxy_set_header X-Original-Method $request_method;", body)
        self.assertIn("proxy_set_header X-Request-Id $govchat_reference;", body)
        timeout = int(re.search(r"proxy_read_timeout (\d+)s;", body).group(1))
        self.assertLessEqual(timeout, 10, "een trage controle mag de chat niet lang ophouden")

    def test_refusal_answer_comes_from_the_admin_and_is_not_cached(self):
        body = location("@govchat_limit_reached")
        self.assertIn("proxy_pass http://$govchat_admin_upstream/api/internal/limits/refused;", body)
        self.assertIn("proxy_method GET;", body)
        self.assertIn("proxy_pass_request_body off;", body)
        self.assertIn('add_header Cache-Control "no-store" always;', body)
        self.assertIn("proxy_set_header X-Request-Id $govchat_reference;", body)

    def test_internal_admin_routes_are_not_published(self):
        # De enige verwijzingen naar de interne routes zijn de twee hierboven.
        self.assertEqual(len(re.findall(r"/api/internal/limits/", CONF)), 2)


if __name__ == "__main__":
    unittest.main()
