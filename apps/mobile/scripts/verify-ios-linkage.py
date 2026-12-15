"""Check required symbols between Kaata's arm64 binaries before TestFlight.

Run with python3 scripts/verify-ios-linkage.py /path/to/Kaata.ipa.
This reads the app and its embedded frameworks directly, without Xcode. It
cannot verify system libraries or replace launching the app on an iPhone.
"""

import argparse
import plistlib
import re
import struct
import sys
import zipfile
from pathlib import Path


LC_SYMTAB = 0x02
LC_DYSYMTAB = 0x0B
LC_LOAD_DYLIB = 0x0C
LC_LOAD_WEAK_DYLIB = 0x80000018
LC_REEXPORT_DYLIB = 0x8000001F
LC_LAZY_LOAD_DYLIB = 0x20
LC_LOAD_UPWARD_DYLIB = 0x80000023
DYLIB_COMMANDS = {
    LC_LOAD_DYLIB, LC_LOAD_WEAK_DYLIB, LC_REEXPORT_DYLIB,
    LC_LAZY_LOAD_DYLIB, LC_LOAD_UPWARD_DYLIB,
}
N_WEAK_REF = 0x40
NLIST_64 = struct.Struct("<IBBHQ")


def cstring(data, offset):
    return data[offset:data.index(b"\0", offset)].decode("utf-8")


def read_image(data):
    """Read two-level namespace linkage from a thin, little-endian arm64 Mach-O."""
    magic, cpu, _, _, count, size, flags, _ = struct.unpack_from("<8I", data)
    if magic != 0xFEEDFACF or cpu != 0x0100000C or not flags & 0x80:
        raise ValueError("Expected a thin arm64 Mach-O with two-level namespace")
    libraries = []
    symbols = dynamic = None
    offset = 32
    for _ in range(count):
        command, length = struct.unpack_from("<II", data, offset)
        if length < 8 or offset + length > 32 + size:
            raise ValueError("Invalid Mach-O load command")
        if command in DYLIB_COMMANDS:
            name_offset, = struct.unpack_from("<I", data, offset + 8)
            name = cstring(data, offset + name_offset)
            libraries.append((name, command == LC_LOAD_WEAK_DYLIB))
        elif command == LC_SYMTAB:
            symbols = struct.unpack_from("<4I", data, offset + 8)
        elif command == LC_DYSYMTAB:
            dynamic = struct.unpack_from("<4I", data, offset + 16)
        offset += length
    if offset != 32 + size or not symbols or not dynamic:
        raise ValueError("Missing or malformed dynamic symbol information")

    table, symbol_count, strings, string_size = symbols
    first_export, export_count, first_import, import_count = dynamic
    if max(first_export + export_count, first_import + import_count) > symbol_count:
        raise ValueError("Invalid dynamic symbol range")
    names = data[strings:strings + string_size]

    def entries(start, count):
        for index in range(start, start + count):
            name, _, _, descriptor, _ = NLIST_64.unpack_from(data, table + index * NLIST_64.size)
            yield cstring(names, name), descriptor

    exports = {name for name, _ in entries(first_export, export_count)}
    imports = set()
    for name, descriptor in entries(first_import, import_count):
        # The upper byte of n_desc identifies the provider, in load command order.
        # Count system libraries too so imports map to the right bundled framework.
        ordinal = descriptor >> 8
        if ordinal in (0, 0xFE, 0xFF) or descriptor & N_WEAK_REF:
            continue  # Self, dynamic lookup, main executable, or optional symbol.
        library, weak = libraries[ordinal - 1]
        if library.startswith("@rpath/") and not weak:
            imports.add((library, name))
    required = {lib for lib, weak in libraries if not weak and lib.startswith("@rpath/")}
    return required, imports, exports


def verify(path):
    with zipfile.ZipFile(path) as archive:
        plist, = [p for p in archive.namelist() if re.fullmatch(r"Payload/[^/]+\.app/Info\.plist", p)]
        root = plist.removesuffix("Info.plist")
        app = plistlib.loads(archive.read(plist))["CFBundleExecutable"]
        images = {app: read_image(archive.read(root + app))}
        prefix = root + "Frameworks/"
        for member in archive.namelist():
            if not member.startswith(prefix):
                continue
            relative = member.removeprefix(prefix)
            if re.fullmatch(r"([^/]+)\.framework/\1|[^/]+\.dylib", relative):
                images["@rpath/" + relative] = read_image(archive.read(member))

    failures = []
    checked = 0
    for consumer, (required, imports, _) in images.items():
        for missing in sorted(required - images.keys()):
            failures.append(f"{consumer} requires missing library {missing}")
        for provider, symbol in sorted(imports):
            checked += 1
            if provider in images and symbol not in images[provider][2]:
                failures.append(f"{consumer} requires {symbol} missing from {provider}")
    if not checked:
        raise ValueError("No bundled library references found to verify")
    print(f"Checked {checked} required symbol references across {len(images)} Mach-O images.")
    return failures


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ipa", type=Path)
    problems = verify(parser.parse_args().ipa)
    for problem in problems:
        print(problem, file=sys.stderr)
    sys.exit(1 if problems else 0)
