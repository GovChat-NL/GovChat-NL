"""Writes a small invented Outlook message (.msg) for the tests.

An Outlook message is an Office container file (folders and streams). No test
package can write one, so this module writes the container itself: just enough
of the format for a reader to open it."""
from __future__ import annotations

import datetime
import struct

SECTOR, MINI, CUTOFF = 512, 64, 4096
FREE, END, FAT_SECTOR, NONE = 0xFFFFFFFF, 0xFFFFFFFE, 0xFFFFFFFD, 0xFFFFFFFF


def container(tree: dict) -> bytes:
    """`tree` maps a name to bytes (a stream) or to a dict (a folder)."""
    entries = [{"name": "Root Entry", "type": 5, "child": NONE, "right": NONE, "data": b""}]

    def add(folder: dict, parent: int) -> None:
        previous = None
        for name, content in sorted(folder.items()):
            index = len(entries)
            entries.append({"name": name, "type": 1 if isinstance(content, dict) else 2, "child": NONE, "right": NONE, "data": b"" if isinstance(content, dict) else content})
            if previous is None:
                entries[parent]["child"] = index
            else:
                entries[previous]["right"] = index
            previous = index
            if isinstance(content, dict):
                add(content, index)

    add(tree, 0)
    mini, mini_fat, big = bytearray(), [], []
    for entry in entries[1:]:
        if entry["type"] != 2:
            continue
        data = entry["data"]
        if len(data) < CUTOFF:
            count = max(1, -(-len(data) // MINI)) if data else 0
            entry["start"] = len(mini_fat) if count else END
            mini_fat += [len(mini_fat) + step + 1 for step in range(count - 1)] + ([END] if count else [])
            mini += data + b"\x00" * (count * MINI - len(data))
        else:
            big.append(entry)
    pad = lambda data: bytes(data) + b"\x00" * (-len(data) % SECTOR)  # noqa: E731
    directory = b"".join(_entry(entry) for entry in entries)
    parts = {"directory": pad(directory), "minifat": pad(b"".join(struct.pack("<I", value) for value in mini_fat) + b"\xff" * (-len(mini_fat) * 4 % SECTOR)), "mini": pad(mini)}
    counts = {name: len(data) // SECTOR for name, data in parts.items()}
    big_counts = [-(-len(entry["data"]) // SECTOR) for entry in big]
    body = sum(counts.values()) + sum(big_counts)
    fat_count = 1
    while fat_count * (SECTOR // 4) < body + fat_count:
        fat_count += 1
    fat = [FAT_SECTOR] * fat_count
    starts = {}
    for name in ("directory", "minifat", "mini"):
        starts[name] = len(fat) if counts[name] else END
        fat += [len(fat) + step + 1 for step in range(counts[name] - 1)] + ([END] if counts[name] else [])
    for entry, count in zip(big, big_counts):
        entry["start"] = len(fat)
        fat += [len(fat) + step + 1 for step in range(count - 1)] + [END]
    fat += [FREE] * (fat_count * (SECTOR // 4) - len(fat))
    entries[0]["start"], entries[0]["size"] = starts["mini"], len(mini)
    directory = pad(b"".join(_entry(entry) for entry in entries))
    header = struct.pack(
        "<8s16sHHHHH6sIIIIIIIII", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", b"\x00" * 16, 0x3E, 3, 0xFFFE, 9, 6, b"\x00" * 6,
        0, fat_count, starts["directory"], 0, CUTOFF, starts["minifat"], counts["minifat"], END, 0,
    ) + b"".join(struct.pack("<I", index if index < fat_count else FREE) for index in range(109))
    return header + b"".join(struct.pack("<I", value) for value in fat) + directory + parts["minifat"] + parts["mini"] + b"".join(pad(entry["data"]) for entry in big)


def _entry(entry: dict) -> bytes:
    name = entry["name"].encode("utf-16-le")
    size = entry.get("size", len(entry["data"]))
    return struct.pack("<64sHBBIII16sIQQIQ", name, len(name) + 2, entry["type"], 1, NONE, entry["right"], entry["child"], b"\x00" * 16, 0, 0, 0, entry.get("start", 0 if entry["type"] != 2 else END), size)


def _text(tag: int, value: str) -> dict:
    return {f"__substg1.0_{tag:04X}001F": value.encode("utf-16-le")}


def _properties(header: int, values: dict) -> bytes:
    """`values` maps (number, type) to the eight bytes of a small value."""
    return b"\x00" * header + b"".join(struct.pack("<HHI8s", kind, number, 6, value) for (number, kind), value in values.items())


def _filetime(moment: datetime.datetime) -> bytes:
    return struct.pack("<Q", int((moment - datetime.datetime(1601, 1, 1, tzinfo=datetime.timezone.utc)).total_seconds() * 10_000_000))


def message(subject="", body="", sender=("", ""), recipients=(), attachments=(), html: bytes | None = None, rtf: bytes | None = None, sent: datetime.datetime | None = None, top=True) -> dict:
    """The folder of a message. `recipients`: (kind, name, address) with kind 1
    To, 2 Cc, 3 Bcc. `attachments`: (name, bytes) or (name, folder of a message)."""
    folder: dict = {}
    folder.update(_text(0x001A, "IPM.Note"))
    folder.update(_text(0x0037, subject))
    if body:
        folder.update(_text(0x1000, body))
    if html is not None:
        folder["__substg1.0_10130102"] = html
    if rtf is not None:
        folder["__substg1.0_10090102"] = struct.pack("<IIII", len(rtf) + 12, len(rtf), 0x414C454D, 0) + rtf
    folder.update(_text(0x0C1A, sender[0]))
    folder.update(_text(0x5D01, sender[1]))
    small = {(0x3FDE, 3): struct.pack("<iI", 65001, 0)}
    if sent:
        small[(0x0039, 0x40)] = _filetime(sent)
    folder["__properties_version1.0"] = _properties(32 if top else 24, small)
    for index, (kind, name, address) in enumerate(recipients):
        folder[f"__recip_version1.0_#{index:08X}"] = {**_text(0x3001, name), **_text(0x39FE, address), "__properties_version1.0": _properties(8, {(0x0C15, 3): struct.pack("<iI", kind, 0)})}
    for index, (name, content) in enumerate(attachments):
        place = {**_text(0x3707, name), "__properties_version1.0": _properties(8, {(0x3705, 3): struct.pack("<iI", 5 if isinstance(content, dict) else 1, 0)})}
        if isinstance(content, dict):
            place["__substg1.0_3701000D"] = content
        else:
            place["__substg1.0_37010102"] = content
        folder[f"__attach_version1.0_#{index:08X}"] = place
    return folder


def build(**options) -> bytes:
    return container(message(**options))
