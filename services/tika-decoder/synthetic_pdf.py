"""Create an entirely synthetic, image-only PDF with a lossless JPX image."""
import io
from pathlib import Path
import argparse

from PIL import Image, ImageDraw, ImageFont, features

MARKER = "DECODER VALIDATION 314159"
WIDTH, HEIGHT = 1800, 900


def make_fixture():
    if not features.check("jpg_2000"):
        raise RuntimeError("Pillow must have JPEG2000/OpenJPEG support")
    image = Image.new("RGB", (WIDTH, HEIGHT), "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=90)
    draw.text((100, 250), "SYNTHETIC IMAGE ONLY", fill="black", font=font)
    draw.text((100, 400), MARKER, fill="black", font=font)
    encoded = io.BytesIO()
    image.save(encoded, format="JPEG2000", no_jp2=True, irreversible=False)
    jpx = encoded.getvalue()
    # Verify lossless encoding independently with OpenJPEG before testing Java.
    decoded = Image.open(io.BytesIO(jpx))
    decoded.load()
    if decoded.size != image.size or decoded.tobytes() != image.tobytes():
        raise AssertionError("JPEG2000 round trip changed the synthetic pixels")
    content = b"q 600 0 0 300 0 0 cm /Im0 Do Q\n"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 300] "
        b"/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>",
        (f"<< /Type /XObject /Subtype /Image /Width {WIDTH} /Height {HEIGHT} "
         f"/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /JPXDecode "
         f"/Length {len(jpx)} >>\nstream\n").encode() + jpx + b"\nendstream",
        f"<< /Length {len(content)} >>\nstream\n".encode() + content + b"endstream",
    ]
    pdf = bytearray(b"%PDF-1.5\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for index, obj in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf.extend(f"{index} 0 obj\n".encode() + obj + b"\nendobj\n")
    xref = len(pdf)
    pdf.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode())
    for offset in offsets[1:]:
        pdf.extend(f"{offset:010d} 00000 n \n".encode())
    pdf.extend((f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\n"
                f"startxref\n{xref}\n%%EOF\n").encode())
    return bytes(pdf)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.write_bytes(make_fixture())
