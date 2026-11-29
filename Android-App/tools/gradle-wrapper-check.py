#!/usr/bin/env python3
"""Checks the pinned Gradle checksum against the official one.

gradle-wrapper.properties pins the distribution to a checksum; that stops a swapped
archive from taking over the build. Whether the pinned number is the RIGHT one nothing
checked: a typo breaks the build loudly, a checksum matching a FOREIGN archive does not.
The official sums live on downloads.gradle.org, which the CI runner reaches.

Reports:
  1. Does the pinned checksum equal the official one for the pinned version? If not: red.
  2. Which version is the newest, and what is ITS checksum (the number needed to update)?
     Only a notice, never red: whether to update is a person's call.

Call:    python3 tools/gradle-wrapper-check.py gradle/wrapper/gradle-wrapper.properties
Returns: 0 if the checksum matches, 1 if it differs or could not be measured at all.
"Not reachable" is red on purpose: this runs where the fetch works, and a ratchet
skipped in silence is worse than none.
"""
import json
import re
import sys
import urllib.request

CURRENT = "https://services.gradle.org/versions/current"


def fetch(url):
    with urllib.request.urlopen(url, timeout=30) as r:
        return r.read().decode("utf-8", "replace").strip()


def official_sum(version):
    # The .sha256 file holds ONLY the checksum, without file name.
    return fetch("https://services.gradle.org/distributions/"
                 "gradle-%s-bin.zip.sha256" % version)


def read(path):
    """(version, pinned checksum) from the properties file."""
    text = open(path, encoding="utf-8").read()
    m = re.search(r"distributionUrl=.*?gradle-([0-9][0-9A-Za-z.\-]*)-bin\.zip", text)
    s = re.search(r"distributionSha256Sum=([0-9a-f]{64})", text)
    return (m.group(1) if m else None), (s.group(1) if s else None)


def main(argv):
    if len(argv) != 2:
        print("Usage: gradle-wrapper-check.py <gradle-wrapper.properties>",
              file=sys.stderr)
        return 2
    version, pinned = read(argv[1])
    if version is None:
        print("::error::%s names no recognisable Gradle version." % argv[1])
        return 1
    if pinned is None:
        # Optional for Gradle, but dropping it is a regression nobody would notice.
        print("::error::distributionSha256Sum is missing in %s. Without it the "
              "wrapper takes any archive found at the address." % argv[1])
        return 1

    print("pinned: Gradle %s, sha256 %s" % (version, pinned))
    try:
        official = official_sum(version)
    except Exception as e:                                        # noqa: BLE001
        print("::error::The official checksum for Gradle %s could not be fetched "
              "(%s). The ratchet stays unchecked." % (version, e))
        return 1

    if official != pinned:
        print("::error::The pinned checksum does NOT match the official one "
              "for Gradle %s.%%0Apinned:   %s%%0Aofficial: %s"
              % (version, pinned, official))
        return 1
    print("  ok — equal to the official one.")

    # ── Notice: the newest version and its checksum ─────────────────────────
    try:
        newest = json.loads(fetch(CURRENT)).get("version")
        if newest and newest != version:
            checksum = official_sum(newest)
            print("::notice title=Gradle::The newest version is %s (pinned "
                  "is %s).%%0Asha256 %s" % (newest, version, checksum))
            print("newest: Gradle %s, sha256 %s" % (newest, checksum))
        elif newest == version:
            print("::notice title=Gradle::%s is the newest version." % version)
    except Exception as e:                                        # noqa: BLE001
        # Only a notice: its failure must not overturn the check above.
        print("  (newest version not reachable: %s)" % e)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
