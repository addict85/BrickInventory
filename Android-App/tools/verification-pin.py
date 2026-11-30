#!/usr/bin/env python3
"""Pins the critical libraries (crypto, network, security) in verification-metadata.xml.

Gradle trusts a PGP key for a whole group by default: any future package of that group
signed with the key is accepted without a checksum. For the groups in CRITICAL that is too
wide. This tool removes their group-wide (and name-wide) trust and instead writes the key
into each artifact entry, next to its SHA-256. Gradle then checks both, and a new version
needs its own reviewed entry.

Usage:
  verification-pin.py <verification-metadata.xml>          rewrites the file in place
  verification-pin.py --check <verification-metadata.xml>  exit 1 if anything is still open

Text-based on purpose: the file keeps Gradle's own formatting, the diff stays reviewable.
Idempotent: a second run changes nothing. Runs after `--write-verification-metadata`
(android.yml, jobs checksums-summary and checksums-propose).
"""
import re
import sys

CRITICAL = {
    "com.squareup.okhttp3",
    "com.squareup.okio",
    "com.squareup.retrofit2",
    "com.jakewharton.retrofit",
    "net.zetetic",
    "androidx.biometric",
    "androidx.credentials",
    "com.google.crypto.tink",
    "org.bouncycastle",
}

ATTR = re.compile(r'(\w+)="([^"]*)"')


def attrs(line):
    return dict(ATTR.findall(line))


def wide(a):
    """Trust without a version covers every future release of the group or package."""
    return a.get("group") in CRITICAL and "version" not in a and a.get("regex") != "true"


def strip_wide_trust(text):
    """(lines without the wide trust, {group: keys})"""
    lines = text.split("\n")
    keys = {}
    out = []
    i = 0
    while i < len(lines):
        z = lines[i]
        s = z.strip()
        if s.startswith("<trusted-key ") and s.endswith("/>"):
            a = attrs(s)
            if wide(a):
                keys.setdefault(a["group"], set()).add(a["id"])
                i += 1
                continue
            out.append(z)
        elif s.startswith("<trusted-key ") and s.endswith(">"):
            head = attrs(s)
            block = []
            i += 1
            while not lines[i].strip().startswith("</trusted-key>"):
                t = attrs(lines[i].strip())
                if lines[i].strip().startswith("<trusting ") and wide(t):
                    keys.setdefault(t["group"], set()).add(head["id"])
                else:
                    block.append(lines[i])
                i += 1
            if block:
                out.append(z)
                out.extend(block)
                out.append(lines[i])
        else:
            out.append(z)
        i += 1
    return out, keys


def pin(lines, keys):
    """Adds the keys to every signed artifact of a critical group; lists artifacts without SHA-256."""
    out = []
    open_items = []
    group = None
    i = 0
    while i < len(lines):
        z = lines[i]
        s = z.strip()
        if s.startswith("<component "):
            a = attrs(s)
            group = a.get("group") if a.get("group") in CRITICAL else None
            component = f'{a.get("group")}:{a.get("name")}:{a.get("version")}'
        elif s.startswith("</component>"):
            group = None
        if group and s.startswith("<artifact ") and s.endswith(">") and not s.endswith("/>"):
            name = attrs(s).get("name")
            content = []
            j = i + 1
            while not lines[j].strip().startswith("</artifact>"):
                content.append(lines[j])
                j += 1
            sha = [x for x in content if x.strip().startswith("<sha256 ")]
            if not sha:
                open_items.append(f"{component} {name}: no SHA-256")
            unsigned = any('reason="Artifact is not signed"' in x for x in sha)
            present = {attrs(x.strip()).get("value") for x in content if x.strip().startswith("<pgp ")}
            indent = (sha[0] if sha else content[0] if content else z + "   ")
            indent = indent[: len(indent) - len(indent.lstrip())]
            added = [] if unsigned else [f'{indent}<pgp value="{k}"/>'
                                         for k in sorted(keys.get(group, set()) - present)]
            out.append(z)
            out.extend(added)
            out.extend(content)
            out.append(lines[j])
            i = j + 1
            continue
        out.append(z)
        i += 1
    return out, open_items


def main(argv):
    check = argv[:1] == ["--check"]
    path = argv[-1]
    old = open(path, encoding="utf-8").read()
    lines, keys = strip_wide_trust(old)
    lines, open_items = pin(lines, keys)
    new = "\n".join(lines)
    if check:
        if new != old or open_items:
            for group, k in sorted(keys.items()):
                print(f"Group-wide trust for {group}: {', '.join(sorted(k))}")
            for o in open_items:
                print(o)
            print("verification-metadata.xml: critical libraries are not pinned one by one "
                  "(python3 tools/verification-pin.py gradle/verification-metadata.xml)")
            return 1
        return 0
    open(path, "w", encoding="utf-8").write(new)
    for o in open_items:
        print(o, file=sys.stderr)
    return 1 if open_items else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
