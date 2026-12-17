"""Local fixture/contract tests; no Docker or network required."""
import re
import unittest
from pathlib import Path

from synthetic_pdf import MARKER, make_fixture

HERE = Path(__file__).resolve().parent
BASE_DIGEST = "sha256:e1355a6497d8250d76e62ec7e71eb9e48f3c6a713b2130a5ca1dd85c61a30aff"
DECODER_SHA256 = "07fb6e3a3040122b846c5e52520033175c3251e2ec8830df82f87cb21f388bb1"


def assert_extraction(status, text):
    normalized = " ".join(text.upper().split())
    if status != 200 or MARKER not in normalized:
        raise AssertionError(f"Not a successful decoder extraction: status={status}, text={text!r}")


class DecoderTests(unittest.TestCase):
    def test_pinned_build_and_inherited_policy(self):
        dockerfile = (HERE / "Dockerfile").read_text()
        self.assertIn("apache/tika:4.3.0-full@" + BASE_DIGEST, dockerfile)
        self.assertIn(DECODER_SHA256, dockerfile)
        self.assertIn("sha256sum -c -", dockerfile)
        self.assertIn("/tika-extras/jai-imageio-jpeg2000-1.4.0.jar", dockerfile)
        self.assertIn("COPY --chmod=0444 tika-config.json /tika-config.json", dockerfile)
        self.assertTrue(dockerfile.rstrip().endswith("USER 35002:35002"))
        self.assertNotRegex(dockerfile, r"(?m)^(ARG|ENV|ENTRYPOINT|EXPOSE)\b")
        self.assertNotIn("apt-get", dockerfile)

    def test_fixture_requires_image_decode(self):
        pdf = make_fixture()
        self.assertTrue(pdf.startswith(b"%PDF-1.5"))
        self.assertEqual(pdf.count(b"/JPXDecode"), 1)
        self.assertNotIn(MARKER.encode(), pdf)
        self.assertNotIn(b"/Font", pdf)
        self.assertNotIn(b"Tj", b"q 600 0 0 300 0 0 cm /Im0 Do Q")
        xref = int(re.search(rb"startxref\n(\d+)", pdf).group(1))
        self.assertTrue(pdf[xref:].startswith(b"xref\n"))

    def test_empty_or_failed_success_rejected(self):
        for status, text in [(200, ""), (200, "\n\t"), (200, "unrelated"), (500, MARKER)]:
            with self.subTest(status=status, text=text), self.assertRaises(AssertionError):
                assert_extraction(status, text)
        assert_extraction(200, "\nDECODER   VALIDATION 314159\n")


if __name__ == "__main__":
    unittest.main()
