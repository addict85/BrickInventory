#!/usr/bin/env python3
"""Checks before an app bundle goes to Google Play (job `check` in android-signing.yml).

  release-check.py bundle KEYTOOL_TXT APP_CERTIFICATE_FILE
      KEYTOOL_TXT is the output of `keytool -printcert -jarfile app-release.aab`.
      APP_CERTIFICATE_FILE (tools/release-certificate.sha256) names the app signing
      certificate: SHA-256, one value per line, `#` starts a comment. The bundle must be
      signed, and none of its certificates may be the app's. GitHub only ever holds the
      upload key, which Google can reset; a bundle with the app key would mean that key
      had reached the CI.

Exit 0 = fine, 1 = rejected, 2 = unusable input. The message goes to stdout; the
workflow sets ::error::.
"""
import re
import sys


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


def bundle(output_path, app_path):
    try:
        app = expected_values(app_path)
        with open(output_path, encoding='utf-8') as f:
            text = f.read()
    except (OSError, ValueError) as e:
        print(f'Input unreadable: {e}')
        return 2
    if not app:
        print(f'{app_path} names no certificate. Enter the SHA-256 of the app signing certificate (docs/ANDROID-RELEASE.md).')
        return 2
    actual = [m.replace(':', '').lower() for m in re.findall(r'SHA256:\s*((?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2})', text)]
    if not actual:
        print('The output of keytool names no certificate: the bundle is not signed.')
        return 2
    if app & set(actual):
        print('The bundle carries the app signing certificate; GitHub may only hold the upload key.')
        return 1
    print(f'Bundle signed with an upload certificate ({actual[0][:16]}…), not with the app key.')
    return 0


def main(argv):
    if len(argv) == 4 and argv[1] == 'bundle':
        return bundle(argv[2], argv[3])
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
