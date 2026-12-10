#!/usr/bin/env python3
"""Checks the versions in libs.versions.toml against the REAL repositories.

Google Maven is out of reach of the development environment (dl.google.com), the CI
runner reaches it, so the measurement happens there. Read are the machine-readable
indexes themselves:

  Google Maven   <host>/<group>/group-index.xml   (all artifacts of the group)
  Maven Central  <host>/<path>/maven-metadata.xml  (all versions)

Pre-releases (alpha, beta, rc, dev, snapshot, eap, M1) never count as "newest".

Call:    python3 tools/versions-check.py gradle/libs.versions.toml
Returns: 0 as soon as anything was measured; 1 only if NOT A SINGLE version was
measurable. A lag does not turn red: whether an older version is right is a person's
call (minCompileSdk decided it for okhttp and coil, not the number). Red is only the
case where the report says nothing and would still look reassuring.
"""
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

GOOGLE = "https://dl.google.com/dl/android/maven2"
CENTRAL = "https://repo1.maven.org/maven2"
PRE = re.compile(r"alpha|beta|rc|dev|snapshot|eap|-m\d", re.I)


_cached = {}
_dead_hosts = set()
# A slow repository must not hold the release build: once a host fails or the budget
# is spent, the rest stays UNCLEAR instead of waiting up to four minutes per URL.
BUDGET_SECONDS = 240
_deadline = time.monotonic() + BUDGET_SECONDS


def fetch(url, attempts=6):
    """With retries: Maven Central throttles (429) many calls in a row.

    A group-index.xml names every artifact of its group, and androidx.camera appears
    four times in the catalog; the cache avoids fetching it again and the throttling.
    """
    if url in _cached:
        return _cached[url]
    host = urllib.parse.urlsplit(url).netloc
    if host in _dead_hosts or time.monotonic() > _deadline:
        _cached[url] = None
        return None
    last = None
    for i in range(attempts):
        if time.monotonic() > _deadline:
            break
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                _cached[url] = r.read()
                return _cached[url]
        except Exception as e:                                # noqa: BLE001
            last = e
            if i < attempts - 1:
                time.sleep(4 * (i + 1))
    print("    (not reachable: %s — %s)" % (url, last))
    _dead_hosts.add(host)
    _cached[url] = None
    return None


def key(v):
    return [int(t) if t.isdigit() else t for t in re.split(r"[.\-]", v)]


def lower(a, b):
    """The lower of two versions; None counts as "unknown"."""
    if a is None or b is None:
        return a or b
    try:
        return a if key(a) <= key(b) else b
    except TypeError:
        return min(a, b)


def stable(versions):
    """Highest stable version, sorted by number parts."""
    clean = [v for v in versions if not PRE.search(v)]
    if not clean:
        return None
    try:
        return max(clean, key=key)
    except TypeError:
        # Mixed types ("2026.08.00" next to "1.0"): lexical, the same result for
        # number schemes of equal length.
        return max(clean)


def google(group, artifact):
    raw = fetch("%s/%s/group-index.xml" % (GOOGLE, group.replace(".", "/")))
    if raw is None:
        return None
    root = ET.fromstring(raw)
    for child in root:
        if child.tag == artifact:
            return stable((child.get("versions") or "").split(","))
    print("    (artifact %s not in the group %s)" % (artifact, group))
    return None


def central(group, artifact):
    raw = fetch("%s/%s/%s/maven-metadata.xml" % (CENTRAL, group.replace(".", "/"), artifact))
    if raw is None:
        return None
    root = ET.fromstring(raw)
    return stable([v.text for v in root.iter("version") if v.text])


def main():
    if len(sys.argv) != 2:
        print("Usage: versions-check.py <libs.versions.toml>", file=sys.stderr)
        return 2
    try:
        import tomllib
    except ImportError:
        import tomli as tomllib                               # type: ignore
    with open(sys.argv[1], "rb") as f:
        d = tomllib.load(f)
    versions = d["versions"]

    # Every coordinate per version reference: `camerax` sits on four artifacts, and a
    # shared number can only rise to where EVERY one of them exists (minimum below).
    coords = {}

    def remember(ref, group, artifact):
        if ref:
            coords.setdefault(ref, [])
            if (group, artifact) not in coords[ref]:
                coords[ref].append((group, artifact))
    for lib in d.get("libraries", {}).values():
        v = lib.get("version")
        remember(v.get("ref") if isinstance(v, dict) else None, lib["group"], lib["name"])
    for pl in d.get("plugins", {}).values():
        v = pl.get("version")
        remember(v.get("ref") if isinstance(v, dict) else None, pl["id"], pl["id"] + ".gradle.plugin")

    GOOGLE_GROUPS = ("androidx.", "com.android.", "com.google.android.", "com.google.mlkit")
    behind, current, unclear, ahead = [], [], [], []

    for ref in sorted(versions):
        have = versions[ref]
        if ref not in coords:
            unclear.append((ref, have, "no library uses this reference"))
            continue
        print("%-30s %s" % (ref, have))
        newest_shared, gap = None, False
        for group, artifact in coords[ref]:
            found = (google(group, artifact) if group.startswith(GOOGLE_GROUPS)
                     else central(group, artifact))
            print("    %s:%s → %s" % (group, artifact, found))
            if found is None:
                gap = True
                continue
            newest_shared = (found if newest_shared is None
                             else lower(newest_shared, found))
        if newest_shared is None:
            unclear.append((ref, have, "index not readable"))
        elif gap:
            unclear.append((ref, have, "only part of the artifacts readable (at most %s)" % newest_shared))
        elif newest_shared == have:
            current.append((ref, have))
        elif lower(have, newest_shared) == newest_shared:
            # Above the highest STABLE one: mostly a pre-release, sometimes a typo.
            # Worth a look, but not "behind".
            ahead.append((ref, have, newest_shared))
        else:
            behind.append((ref, have, newest_shared))

    print("\n" + "=" * 68)
    print("CURRENT (%d) — the listed number is the highest stable one:" % len(current))
    for ref, v in current:
        print("  %-30s %s" % (ref, v))
    print("\nBEHIND (%d) — a higher stable version exists:" % len(behind))
    for ref, have, n in behind:
        print("  %-30s %-14s → %s" % (ref, have, n))
    print("\nAHEAD (%d) — listed is more than the index knows as stable:" % len(ahead))
    for ref, have, n in ahead:
        print("  %-30s %-14s highest stable: %s" % (ref, have, n))
    print("\nUNCLEAR (%d) — not measured, so not claimed either:" % len(unclear))
    for ref, have, why in unclear:
        print("  %-30s %-14s %s" % (ref, have, why))

    # One annotation for all: GitHub shows at most ten per step and level and drops
    # the rest silently, and a log of a thousand lines nobody reads.
    def lines(title, entries):
        return [title] + ["  " + e for e in entries]

    open_items = []
    open_items += lines("BEHIND:", ["%s %s -> %s" % (r, i, n) for r, i, n in behind]) if behind else []
    open_items += lines("AHEAD (listed > highest stable):",
                        ["%s %s, index knows %s" % (r, i, n) for r, i, n in ahead]) if ahead else []
    open_items += lines("UNCLEAR (not measured):",
                        ["%s %s — %s" % (r, i, w) for r, i, w in unclear]) if unclear else []
    if open_items:
        print("::warning title=Fassungen::" + "%0A".join(open_items))
    else:
        print("::notice title=Fassungen::Every measured version is the "
              "highest stable one.")
    print("::notice title=Fassungen gemessen::current %d, behind %d, "
          "ahead %d, unclear %d"
          % (len(current), len(behind), len(ahead), len(unclear)))

    # Without network or with the wrong file the lists above would be empty and the
    # report would look like "nothing to do".
    measured = len(current) + len(behind) + len(ahead)
    if measured == 0:
        print("\n::error::Not a single version could be measured; this "
              "report says nothing.")
        return 1
    print("\n%d of %d versions measured." % (measured, len(versions)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
