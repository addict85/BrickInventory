#!/usr/bin/env python3
"""Checks before publishing an APK (job `apk-check` in android-signing.yml).

  release-check.py certificate CERTIFICATE_TXT EXPECTED_FILE
      CERTIFICATE_TXT is the output of `apksigner verify --print-certs`. Every named
      signing certificate must be in EXPECTED_FILE (SHA-256, one value per line, `#`
      starts a comment). A swapped key in the environment would otherwise only show
      when updates fail; a new installation via the direct link would take it silently.

  release-check.py version OLD_VERSION_JSON NEW_CODE COMMIT
      The versionCode must be above the published one; equal only for the same commit
      (a repeated run). Otherwise an older state of main would go out as “newest APK”.
      OLD_VERSION_JSON `-`: nothing published yet.

  release-check.py description DATA_JSON APK OUTPUT_METADATA COMMIT STORE
      DATA_JSON is the signed content of version-signiert.json (openssl checks the
      signature in the workflow). It must describe exactly this APK: versionCode and
      versionName as in AGP's output-metadata.json, size and SHA-256 of the file, the
      commit, and the address STORE/BrickInventory-<versionCode>.apk — the immutable
      attachment of this version. Plus a deadline: `ausgestellt` now (at most a day old)
      and `gueltigBis` after it, at most 90 days — without it an older description
      could silently be uploaded again.

  release-check.py key DELIVERED_PEM APP_PEM
      DELIVERED_PEM is the public description key the signing job signed with (missing
      file: none). APP_PEM is res/raw/description_key.pem of the app. If the app names
      keys, the delivered one must be among them; otherwise the devices would reject the
      description. If it names none, it would accept no description: exit 3, so the
      workflow makes that visible (tag: no release).

Exit 0 = fine, 1 = rejected, 2 = unusable input, 3 = app without key. The message goes to
stdout; the workflow sets ::error::, because an expected no (probe key) is no error there.
"""
import base64
import hashlib
import json
import os
import re
import sys
import time


def expected_values(path):
    values = set()
    with open(path, encoding='utf-8') as f:
        for line in f:
            value = line.split('#', 1)[0].strip().replace(':', '').lower()
            if value:
                if not re.fullmatch(r'[0-9a-f]{64}', value):
                    raise ValueError(f'not a SHA-256: {line.strip()}')
                values.add(value)
    return values


def certificate(output_path, expected_path):
    try:
        expected = expected_values(expected_path)
    except (OSError, ValueError) as e:
        print(f'Expected values unreadable: {e}')
        return 2
    if not expected:
        print(f'{expected_path} names no certificate. Enter the SHA-256 of the release certificate (docs/ANDROID-RELEASE.md, Teil 2).')
        return 2
    with open(output_path, encoding='utf-8') as f:
        actual = [m.lower() for m in re.findall(r'certificate SHA-256 digest: ([0-9a-fA-F]{64})', f.read())]
    if not actual:
        print('The output of apksigner names no certificate.')
        return 2
    foreign = sorted(set(actual) - expected)
    if foreign:
        print('Signed with a certificate other than the stored one: ' + ', '.join(foreign))
        return 1
    print(f'Signing certificate as stored ({actual[0][:16]}…).')
    return 0


def version(old_path, new_code, commit):
    if not re.fullmatch(r'[0-9]+', new_code):
        print(f'versionCode “{new_code}” is not a number.')
        return 2
    if old_path == '-':
        print('No published version yet.')
        return 0
    try:
        with open(old_path, encoding='utf-8') as f:
            old = json.load(f)
        old_code = int(old['versionCode'])
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f'Published version.json unreadable: {e}')
        return 2
    new = int(new_code)
    if new > old_code or (new == old_code and old.get('commit') == commit):
        print(f'versionCode {new} follows {old_code}.')
        return 0
    print(f'versionCode {new} is not above the published {old_code} ({old.get("commit")}). '
          'An older state is not published as newest APK.')
    return 1


DAY = 86400


def deadline(issued, valid_until, now):
    """What is wrong with `ausgestellt`/`gueltigBis`; empty if both fit."""
    if not all(isinstance(w, int) and not isinstance(w, bool) for w in (issued, valid_until)):
        return [f'ausgestellt/gueltigBis missing or not numbers ({issued!r}, {valid_until!r})']
    if not now - DAY <= issued <= now + 300:
        return [f'ausgestellt {issued} is not around now ({now})']
    if not 0 < valid_until - issued <= 90 * DAY:
        return [f'gueltigBis {valid_until} is not 1 second to 90 days after ausgestellt']
    return []


def description(data_path, apk_path, meta_path, commit, store):
    try:
        with open(data_path, encoding='utf-8') as f:
            data = json.load(f)
        with open(meta_path, encoding='utf-8') as f:
            element = json.load(f)['elements'][0]
        with open(apk_path, 'rb') as f:
            checksum = hashlib.sha256(f.read()).hexdigest()
        size = os.path.getsize(apk_path)
    except (OSError, ValueError, KeyError, IndexError, TypeError) as e:
        print(f'Input unreadable: {e}')
        return 2
    expected = {
        'versionCode': element.get('versionCode'),
        'versionName': element.get('versionName'),
        'commit': commit,
        'apkSize': size,
        'apkSha256': checksum,
        'apkUrl': f"{store.rstrip('/')}/BrickInventory-{element.get('versionCode')}.apk",
    }
    wrong = [f'{k}: {data.get(k)!r} instead of {v!r}' for k, v in expected.items() if data.get(k) != v]
    wrong += deadline(data.get('ausgestellt'), data.get('gueltigBis'), int(time.time()))
    if wrong:
        print('The description does not match the APK: ' + '; '.join(wrong))
        return 1
    print(f'Description matches the APK (versionCode {expected["versionCode"]}).')
    return 0


def pem_keys(path):
    """The public keys (DER) of a PEM file; text outside the blocks does not count."""
    with open(path, encoding='utf-8') as f:
        text = f.read()
    blocks = re.findall(r'-----BEGIN PUBLIC KEY-----([A-Za-z0-9+/=\s]+)-----END PUBLIC KEY-----', text)
    if text.count('-----BEGIN') != len(blocks):
        raise ValueError(f'{path}: a block is not a public key')
    return [base64.b64decode(''.join(b.split()), validate=True) for b in blocks]


def key(delivered_path, app_path):
    try:
        app = pem_keys(app_path)
        delivered = pem_keys(delivered_path) if os.path.exists(delivered_path) else []
    except (OSError, ValueError) as e:
        print(f'Key unreadable: {e}')
        return 2
    if not app:
        print('The app names no description key; it would accept no description.')
        return 3
    if len(delivered) != 1:
        print('The app demands a description key, the description carries none.')
        return 1
    if delivered[0] not in app:
        print("The signing job's description key is not in the app.")
        return 1
    print('Description key is in the app.')
    return 0


def main(argv):
    command = argv[1] if len(argv) > 1 else ''
    if len(argv) == 4 and command == 'certificate':
        return certificate(argv[2], argv[3])
    if len(argv) == 5 and command == 'version':
        return version(argv[2], argv[3], argv[4])
    if len(argv) == 7 and command == 'description':
        return description(*argv[2:7])
    if len(argv) == 4 and command == 'key':
        return key(argv[2], argv[3])
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
