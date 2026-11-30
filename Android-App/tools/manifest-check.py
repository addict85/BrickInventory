#!/usr/bin/env python3
"""Checks the merged manifest of the finished release APK.

Reads the output of `aapt2 dump xmltree --file AndroidManifest.xml <apk>`: libraries
bring their own components (WorkManager, Profileinstaller, Glance), and a new version
with an exported component does not show in the source.

Red (exit 1) if
  - the application is debuggable or testOnly, allowBackup is not false or cleartext is allowed,
  - an exported component is not in tools/manifest-exported.txt or demands a different
    permission there than in the APK,
  - the APK asks for a permission not in tools/manifest-permissions.txt
    (such as READ_PHONE_STATE from a new library version),
  - Google's datatransport finds a backend (meta-data `backend:` on
    TransportBackendDiscovery): through it ML Kit reports usage data to Google.

Usage: manifest-check.py <xmltree.txt> <allowlist.txt> <permissions.txt>
"""
import re
import sys

ANDROID = 'http://schemas.android.com/apk/res/android:'
COMPONENTS = ('activity', 'activity-alias', 'service', 'receiver', 'provider')
TELEMETRY = 'com.google.android.datatransport.runtime.backends.TransportBackendDiscovery'
TRUE = ('true', '0xffffffff', '(type 0x12)0xffffffff')


def tree(text):
    """Elements as (name, attributes, children), from the indentation of aapt2."""
    root = ('', {}, [])
    stack = [(-1, root)]
    for line in text.splitlines():
        depth = len(line) - len(line.lstrip(' '))
        z = line.strip()
        if z.startswith('E: '):
            el = (z[3:].split(' ')[0], {}, [])
            while stack[-1][0] >= depth:
                stack.pop()
            stack[-1][1][2].append(el)
            stack.append((depth, el))
        elif z.startswith('A: '):
            m = re.match(r'A: (?:[^=]*:)?([\w]+)(?:\(0x[0-9a-f]+\))?=(.*)$', z)
            if m:
                value = m.group(2)
                s = re.match(r'"([^"]*)"', value)
                stack[-1][1][1][m.group(1)] = s.group(1) if s else value.strip()
    return root


def every(el, name):
    for k in el[2]:
        if k[0] == name:
            yield k
        yield from every(k, name)


def allowlist(path):
    allowed = {}
    for line in open(path, encoding='utf-8'):
        line = line.split('#', 1)[0].strip()
        if line:
            name, _, permission = line.partition(' ')
            allowed[name] = permission.strip() or None
    return allowed


def permissions(path):
    return {z.split('#', 1)[0].strip() for z in open(path, encoding='utf-8')} - {''}


def check(xmltree, allowed, granted=frozenset()):
    w = tree(xmltree)
    apps = list(every(w, 'application'))
    if len(apps) != 1:
        return ['no <application> found in the manifest; did the aapt2 format change?']
    app = apps[0][1]
    errors = []
    if app.get('debuggable') in TRUE:
        errors.append('android:debuggable is set')
    if app.get('testOnly') in TRUE:
        errors.append('android:testOnly is set')
    for kind in ('uses-permission', 'uses-permission-sdk-23'):
        for el in every(w, kind):
            name = el[1].get('name', '?')
            if name not in granted:
                errors.append(f'{kind} {name} is not in tools/manifest-permissions.txt')
    if app.get('allowBackup') not in ('false', '0x0', '(type 0x12)0x0'):
        errors.append(f'android:allowBackup is not false ({app.get("allowBackup")})')
    if app.get('usesCleartextTraffic') in TRUE:
        errors.append('android:usesCleartextTraffic is on')
    seen = 0
    for kind in COMPONENTS:
        for el in every(apps[0], kind):
            seen += 1
            a = el[1]
            if a.get('exported') not in TRUE:
                continue
            name, permission = a.get('name', '?'), a.get('permission')
            if name not in allowed:
                errors.append(f'{kind} {name} is exported and not in the allowlist (permission {permission})')
            elif allowed[name] != permission:
                errors.append(f'{kind} {name}: demands {permission}, expected {allowed[name]}')
    if seen == 0:
        errors.append('no component found; did the aapt2 format change?')
    for service in every(apps[0], 'service'):
        if service[1].get('name') != TELEMETRY:
            continue
        for entry in every(service, 'meta-data'):
            name = entry[1].get('name', '')
            if name.startswith('backend:'):
                errors.append(f'datatransport has a backend ({name[8:]}): ML Kit sends usage data '
                              f'to Google through it. Remove it in the app manifest with tools:node="remove".')
    return errors


def main():
    if len(sys.argv) != 4:
        print(__doc__)
        return 2
    errors = check(open(sys.argv[1], encoding='utf-8').read(), allowlist(sys.argv[2]),
                   permissions(sys.argv[3]))
    for f in errors:
        print(f'::error title=Manifest::{f}')
    print('Manifest in order' if not errors else f'{len(errors)} finding(s) in the manifest')
    return 1 if errors else 0


if __name__ == '__main__':
    sys.exit(main())
