#!/usr/bin/env python3
"""Checks the FINISHED release APK for what R8 may have shrunk away.

The unit tests run on the JVM, where R8 never runs: a worker without doWork() or a
missing string only fails on the device. Hence this reads the APK that gets uploaded.

1. Every own class extending androidx.work must have doWork(). The name survives
   renaming because it overrides a framework method, which makes it a usable anchor.
2. Every R.string.X used in the Kotlin source must be in the APK; a missing one throws
   Resources.NotFoundException, on the device only.
3. Classes Room loads by NAME need their no-argument constructor; without it
   WorkManager does not start ("WorkDatabase_Impl.<init> []").
4. The API models are renamed: a keep rule for the whole contract package would show
   the API surface in clear text. Sample: SetItem.
5. Every server call still names its answer type. R8 turns a dropped class into Object
   in the generic signature; Retrofit then finds no converter and sends nothing.

Counter-check for 5: without the keep rule for ch.brickinventoryapp.contract.** the check
names api/v2/device/step/approval (the confirmation of a voucher) and three more calls.

Call: apk-check.py <app.apk> <source-dir> [<source-dir> …]
"""
import re
import struct
import sys
import zipfile
from pathlib import Path

OWN = 'Lch/brickinventoryapp/'
INHERITS = 'Landroidx/work/'

# Classes reached ONLY via Class.forName(<name>), with the member that needs to survive.
# Listed here rather than as a source rule because it is a statement about the APK.
# WorkDatabase_Impl: Room builds the name from the database class and calls
# getDeclaredConstructor(); without it WorkManager does not start.
BY_NAME = {
    'Landroidx/work/impl/WorkDatabase_Impl;': '<init>',
}

# Texts only the build without a store shows (AppVersion.storeUpdates). In the store build the
# condition is a constant, so R8 rightly drops them with their branch. Named one by one, so that
# any other lost string still counts.
WITHOUT_STORE = {'about_updates_yourself', 'privacy_text_no_store'}

# If it keeps its name in the APK, a rule holds the whole model package again.
MODEL_SAMPLE = "Lch/brickinventoryapp/contract/SetItem;"


class Dex:
    """As much of the DEX format as the questions above need."""

    def __init__(self, raw: bytes):
        self.d = raw
        self.string_ids = self.u32(0x3C)
        self.type_ids = self.u32(0x44)
        self.method_ids = self.u32(0x5C)
        self.class_defs_size = self.u32(0x60)
        self.class_defs = self.u32(0x64)

    def u32(self, o): return struct.unpack('<I', self.d[o:o + 4])[0]

    def uleb(self, o):
        r = s = 0
        while True:
            b = self.d[o]
            o += 1
            r |= (b & 0x7F) << s
            s += 7
            if not b & 0x80:
                return r, o

    def s(self, i):
        off = self.u32(self.string_ids + 4 * i)
        n, off = self.uleb(off)
        return self.d[off:off + n * 4].split(b'\x00')[0].decode('utf-8', 'replace')

    def type_name(self, i): return self.s(self.u32(self.type_ids + 4 * i))

    def classes(self):
        """(name, superclass, [method names]) per defined class."""
        for i in range(self.class_defs_size):
            o = self.class_defs + i * 32
            name = self.type_name(self.u32(o))
            parent = self.type_name(self.u32(o + 8))
            data = self.u32(o + 24)
            methods = []
            if data:
                p = data
                sf, p = self.uleb(p)
                inf, p = self.uleb(p)
                dm, p = self.uleb(p)
                vm, p = self.uleb(p)
                for _ in range(sf + inf):
                    _a, p = self.uleb(p)
                    _b, p = self.uleb(p)
                for count in (dm, vm):
                    midx = 0
                    for _ in range(count):
                        di, p = self.uleb(p)
                        _acc, p = self.uleb(p)
                        _code, p = self.uleb(p)
                        midx += di
                        methods.append(self.s(self.u32(self.method_ids + midx * 8 + 4)))
            yield name, parent, methods

    def value(self, p):
        """One encoded_value: (string, list or None for any other kind, next offset)."""
        kind, p = self.d[p], p + 1
        arg, kind = kind >> 5, kind & 0x1F
        if kind == 0x17:
            return self.s(int.from_bytes(self.d[p:p + arg + 1], 'little')), p + arg + 1
        if kind == 0x1C:
            n, p = self.uleb(p)
            items = []
            for _ in range(n):
                v, p = self.value(p)
                items.append(v)
            return items, p
        if kind == 0x1D:
            return self.annotation(p)[1], self.annotation(p)[2]
        return None, p if kind in (0x1E, 0x1F) else p + arg + 1

    def annotation(self, p):
        """(type, {element: value}, next offset)"""
        t, p = self.uleb(p)
        n, p = self.uleb(p)
        elements = {}
        for _ in range(n):
            name, p = self.uleb(p)
            elements[self.s(name)], p = self.value(p)
        return self.type_name(t), elements, p

    def method_annotations(self):
        """Per annotated method: {annotation type: elements}."""
        for i in range(self.class_defs_size):
            o = self.u32(self.class_defs + i * 32 + 20)
            if not o:
                continue
            fields, methods = self.u32(o + 4), self.u32(o + 8)
            for m in range(methods):
                group = self.u32(o + 16 + fields * 8 + m * 8 + 4)
                found = {}
                for k in range(self.u32(group)):
                    # One byte of visibility before the annotation itself.
                    t, elements, _ = self.annotation(self.u32(group + 4 + 4 * k) + 1)
                    found[t] = elements
                yield found


def untyped_calls(dexes):
    """(number of server calls, addresses of those whose answer type is gone)."""
    calls, lost = 0, []
    for dex in dexes:
        for found in dex.method_annotations():
            signature = ''.join(found.get('Ldalvik/annotation/Signature;', {}).get('value') or [])
            for elements in found.values():
                address = elements.get('value')
                if isinstance(address, str) and address.startswith('api/'):
                    calls += 1
                    # The answer stands in Response<…> or Call<…>; Object there means: nobody knows the class any more.
                    if not signature or '<Ljava/lang/Object;>' in signature or '<*>' in signature:
                        lost.append(address)
    return calls, sorted(lost)


def error(text: str) -> None:
    print(f'::error title=APK check::{text}')


def main() -> int:
    # One source folder per module: the users of strings sit in all of them.
    apk, sources = Path(sys.argv[1]), [Path(p) for p in sys.argv[2:]]
    z = zipfile.ZipFile(apk)
    findings = []

    # ── 1. Workers with doWork ──────────────────────────────────────────────
    workers = {}
    for entry in z.namelist():
        if not re.fullmatch(r'classes\d*\.dex', entry):
            continue
        for name, parent, methods in Dex(z.read(entry)).classes():
            if name.startswith(OWN) and parent.startswith(INHERITS):
                workers[name] = methods

    if not workers:
        findings.append(
            'No own worker class found in the APK. Either the price alert was '
            'removed (then this check goes too) or R8 dropped the class entirely.')
    for name, methods in sorted(workers.items()):
        if 'doWork' in methods:
            print(f'  OK   {name}  ({len(methods)} methods, doWork present)')
        else:
            findings.append(
                f'{name} has no doWork(): R8 shrank it away. The WorkManager keep '
                f'rule only names the constructor; the rest needs its own rule in '
                f'proguard-rules.pro. Left: {", ".join(methods) or "nothing but the class"}')

    # ── 3. Classes loaded by reflection, with their member ──────────────────
    # Over ALL classes, not only the own ones: the failure sat in a library.
    found = {}
    for entry in z.namelist():
        if not re.fullmatch(r'classes\d*\.dex', entry):
            continue
        for name, _parent, methods in Dex(z.read(entry)).classes():
            if name in BY_NAME:
                found[name] = methods

    for name, member in sorted(BY_NAME.items()):
        methods = found.get(name)
        if methods is None:
            findings.append(
                f'{name} is not in the APK at all. Room loads it by name; without it '
                f'the device throws ClassNotFoundException. Keep rule in proguard-rules.pro?')
        elif member not in methods:
            findings.append(
                f'{name} has no {member}(): R8 shrank it away. Room calls '
                f'getDeclaredConstructor(), which on the device gives '
                f'"NoSuchMethodException: {name[1:-1].replace("/", ".")}.{member} []". '
                f'Left: {", ".join(methods) or "nothing but the class"}')
        else:
            print(f'  OK   {name}  ({member} present)')

    # ── 4. API models renamed ───────────────────────────────────────────────
    names = set()
    for entry in z.namelist():
        if re.fullmatch(r'classes\d*\.dex', entry):
            names.update(name for name, _p, _m in Dex(z.read(entry)).classes())
    models = sorted(n for n in names if n.startswith('Lch/brickinventoryapp/contract/'))
    if MODEL_SAMPLE in names:
        findings.append(
            f'{MODEL_SAMPLE} keeps its name in the APK: a keep rule holds the API '
            f'models in clear text again ({len(models)} classes under contract).')
    else:
        print(f'  OK   API models renamed ({len(models)} classes kept their name)')

    # ── 5. Server calls with their answer type ──────────────────────────────
    calls, lost = untyped_calls(Dex(z.read(e)) for e in z.namelist() if re.fullmatch(r'classes\d*\.dex', e))
    if not calls:
        findings.append('No server call (api/…) found in the APK: the check no longer recognises Retrofit methods.')
    for address in lost:
        findings.append(
            f'{address} lost its answer type: R8 dropped the class, Retrofit has no converter for Object '
            f'and the call never leaves the device. Keep rule for ch.brickinventoryapp.contract.** in proguard-rules.pro?')
    print(f'  {calls} server calls checked, {len(lost)} without an answer type')

    # ── 2. Used strings must be in the APK ──────────────────────────────────
    arsc = z.read('resources.arsc')
    used = {}
    for kt in (k for q in sources for k in q.rglob('*.kt')):
        for hit in re.finditer(r'R\.string\.([a-z0-9_]+)', kt.read_text(encoding='utf-8')):
            used.setdefault(hit.group(1), kt.name)

    for name in sorted(WITHOUT_STORE - used.keys()):
        findings.append(f'WITHOUT_STORE names R.string.{name}, which no source uses any more. Remove the entry.')

    missing = [(n, w) for n, w in sorted(used.items())
               if n not in WITHOUT_STORE and re.search(rb'(?<![a-z0-9_])' + n.encode() + rb'(?![a-z0-9_])', arsc) is None]
    print(f'  {len(used)} used strings checked, {len(missing)} missing in the APK')
    if missing:
        # Tells removed resources apart from renamed (obfuscated) ones.
        print(f'  resources.arsc: {len(arsc)} bytes, obfuscated names: '
              f'{"yes" if b"obfuscated" in arsc else "no"}, '
              f'present for example: {[n for n in list(used)[:400] if (n, used[n]) not in missing][:5]}')
    for name, where in missing:
        findings.append(
            f'R.string.{name} is used in {where} but is not in resources.arsc; on '
            f'the device that gives Resources.NotFoundException. Mostly because R8 '
            f'removed the code that uses it.')

    for t in findings:
        error(t)
    if findings:
        print(f'\nAPK check: {len(findings)} finding(s).')
        return 1
    print('\nAPK check: nothing to object to.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
