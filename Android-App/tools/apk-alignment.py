#!/usr/bin/env python3
"""16 KB memory pages: measures the alignment of the native libraries in the APK.

Measures the RESULT instead of trusting a library version number: a later release
may be aligned again, another library may fall back, and the AARs on dl.google.com
are out of reach of the development environment anyway.

Every `lib/<abi>/*.so` is an ELF file; its PT_LOAD program headers carry `p_align`.
Below 16384 Android cannot load the library on a device with 16 KB pages. Read
straight from the zip entry with the standard library.

Only 64-bit libraries count: 16 KB pages exist only on 64-bit kernels, and Google
requires the alignment for arm64-v8a and x86_64 only. Told apart by the ELF header
(e_ident[EI_CLASS]) rather than the folder name, which would need upkeep for every new
64-bit architecture.

Call:    python3 tools/apk-alignment.py <path-to-apk>
Returns: 0 if every 64-bit library is aligned to at least 16 KB, else 1.
"""
import struct
import sys
import zipfile

PAGE = 16 * 1024
PT_LOAD = 1


def alignment(data):
    """(is64, largest p_align of all PT_LOAD), or None if not an ELF file."""
    if len(data) < 64 or data[:4] != b"\x7fELF":
        return None
    # e_ident[EI_CLASS]: 1 = 32 bit, 2 = 64 bit. Width AND position of the fields
    # differ, hence two branches instead of one formula.
    is64 = data[4] == 2
    order = "<" if data[5] == 1 else ">"

    if is64:
        e_phoff, = struct.unpack_from(order + "Q", data, 0x20)
        e_phentsize, e_phnum = struct.unpack_from(order + "HH", data, 0x36)
    else:
        e_phoff, = struct.unpack_from(order + "I", data, 0x1C)
        e_phentsize, e_phnum = struct.unpack_from(order + "HH", data, 0x2A)

    largest = 0
    for i in range(e_phnum):
        off = e_phoff + i * e_phentsize
        if off + e_phentsize > len(data):
            break
        p_type, = struct.unpack_from(order + "I", data, off)
        if p_type != PT_LOAD:
            continue
        # p_align is the LAST field of the program header: at 0x30 (8 bytes) for
        # 64 bit, at 0x1C (4 bytes) for 32 bit.
        if is64:
            p_align, = struct.unpack_from(order + "Q", data, off + 0x30)
        else:
            p_align, = struct.unpack_from(order + "I", data, off + 0x1C)
        largest = max(largest, p_align)
    return is64, largest


def main():
    if len(sys.argv) != 2:
        print("Usage: apk-alignment.py <apk>", file=sys.stderr)
        return 2
    apk = sys.argv[1]

    bad, good, exempt = [], [], []
    with zipfile.ZipFile(apk) as z:
        names = [n for n in z.namelist() if n.startswith("lib/") and n.endswith(".so")]
        for name in sorted(names):
            with z.open(name) as f:
                measured = alignment(f.read())
            if measured is None:
                print("::warning::%s is not a readable ELF file; skipped" % name)
                continue
            is64, a = measured
            if not is64:
                exempt.append((name, a))
            elif a >= PAGE:
                good.append((name, a))
            else:
                bad.append((name, a))

    # Only 64-bit libraries count: without any, the check measured nothing and would
    # still be green. 32-bit files do not help, they are the exempt ones.
    if not good and not bad:
        print("::error::No native 64-bit library found in the APK; the check would "
              "run empty. Either the path is wrong, the pattern `lib/*/*.so` no "
              "longer matches, or the APK has no 64-bit architecture any more "
              "(%d 32-bit files seen)." % len(exempt))
        return 1

    for name, a in good:
        print("  ok   %s  p_align=%d" % (name, a))
    for name, a in exempt:
        # Not "ok": nothing was passed here, nothing was required.
        print("  --   %s  p_align=%d  (32 bit, 16 KB does not apply)" % (name, a))
    for name, a in bad:
        print("::error::%s is aligned to %d bytes, %d are needed. On a device with "
              "16 KB memory pages this library does not load." % (name, a, PAGE))

    print("\n%d of %d 64-bit libraries aligned, %d not; "
          "%d 32-bit libraries exempt."
          % (len(good), len(good) + len(bad), len(bad), len(exempt)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
