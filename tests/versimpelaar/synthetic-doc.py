"""Minimal Word 97 compound rejection fixture, never a renamed RTF.

This is not a complete valid Word document. A strict parser may reject it;
do not count rejection as successful DOC extraction coverage.
"""
import pathlib
import struct
import sys

def legacy_doc():
    text = 'Synthetische aanvraag.\rDe subsidie bedraagt 125 euro.\rArtikel 4 blijft van toepassing.\r'
    word = bytearray(4096)
    struct.pack_into('<HHHHHH', word, 0, 0xA5EC, 0xC1, 0, 0x413, 0, 0x1200)
    struct.pack_into('<II', word, 24, 1024, 1024 + len(text))
    struct.pack_into('<H', word, 32, 14)
    struct.pack_into('<H', word, 62, 22)
    struct.pack_into('<I', word, 76, len(text))
    struct.pack_into('<H', word, 152, 93)
    piece = struct.pack('<II', 0, len(text)) + struct.pack('<HIH', 0, 0x40000000 | (1024 * 2), 0)
    clx = b'\x02' + struct.pack('<I', len(piece)) + piece
    struct.pack_into('<II', word, 154 + 33 * 8, 0, len(clx))
    word[1024:1024 + len(text)] = text.encode('cp1252')
    table = clx.ljust(4096, b'\0')
    header = bytearray(512)
    header[:8] = bytes.fromhex('d0cf11e0a1b11ae1')
    struct.pack_into('<HHHHH', header, 24, 0x3E, 3, 0xFFFE, 9, 6)
    struct.pack_into('<IIIIIIIII', header, 40, 0, 1, 1, 0, 4096, 0xFFFFFFFE, 0, 0xFFFFFFFE, 0)
    struct.pack_into('<109I', header, 76, 0, *([0xFFFFFFFF] * 108))
    fat = [0xFFFFFFFF] * 128
    fat[0], fat[1] = 0xFFFFFFFD, 0xFFFFFFFE
    for start in (2, 10):
        for n in range(start, start + 7): fat[n] = n + 1
        fat[start + 7] = 0xFFFFFFFE
    def entry(name, kind, start, size, left=0xFFFFFFFF, right=0xFFFFFFFF, child=0xFFFFFFFF):
        data = bytearray(128)
        name = (name + '\0').encode('utf-16le')
        data[:len(name)] = name
        struct.pack_into('<HBBIII', data, 64, len(name), kind, 1, left, right, child)
        struct.pack_into('<IQ', data, 116, start, size)
        return data
    directory = entry('Root Entry', 5, 0xFFFFFFFE, 0, child=1)
    directory += entry('WordDocument', 2, 2, 4096, left=2)
    directory += entry('1Table', 2, 10, 4096)
    directory += bytearray(128)
    return bytes(header) + struct.pack('<128I', *fat) + directory + word + table

if __name__ == '__main__':
    target = pathlib.Path(sys.argv[1])
    target.write_bytes(legacy_doc())
    print('Synthetic Word 97 compound document generated.')
