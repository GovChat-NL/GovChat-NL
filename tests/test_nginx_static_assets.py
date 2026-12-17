"""LibreChat's build files are not throttled by the general API limit.

LibreChat v0.8.9 asks for well over a hundred files under /assets/ on the first
page view. Under the general limit (20 per second, burst 60) part of them got
429 and the login page stayed blank; the browser test in tests/e2e found it.
"""
import pathlib
import re
import unittest

CONF = (pathlib.Path(__file__).resolve().parents[1] / "nginx" / "librechat-overlay.conf").read_text(encoding="utf-8")


def location(pattern):
    match = re.search(r"\n  location " + re.escape(pattern) + r" \{\n(.*?)\n  \}\n", CONF, re.S)
    if not match:
        raise AssertionError(f"location {pattern} ontbreekt")
    return match.group(1)


class StaticAssetsTest(unittest.TestCase):
    def test_assets_have_their_own_generous_limit(self):
        body = location("~ ^/assets/[^/]+$")
        burst = int(re.search(r"limit_req zone=static_assets_per_ip burst=(\d+)", body).group(1))
        self.assertGreaterEqual(burst, 300)
        self.assertNotIn("general_api_per_ip", body)
        self.assertIn("zone=static_assets_per_ip:10m", CONF)

    def test_locale_and_branding_locations_still_come_first(self):
        assets = CONF.index("location ~ ^/assets/[^/]+$")
        self.assertLess(CONF.index("location ~ ^/assets/locale-"), assets)
        self.assertLess(CONF.index("location ~ ^/(?:assets/(?:govchat-branding"), assets)


if __name__ == "__main__":
    unittest.main()
