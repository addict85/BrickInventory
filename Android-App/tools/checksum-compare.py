#!/usr/bin/env python3
"""Compares two verification-metadata.xml and writes a Markdown overview: new, removed
and components with a changed checksum or key, plus new groups and newly trusted PGP
keys (group regex first), both highlighted.

Usage: checksum-compare.py <old.xml> <new.xml>

A changed checksum for the same version is the case someone has to look at: the same
artifact should never have different bytes.
"""
import sys
import xml.etree.ElementTree as ET

NS = "{https://schema.gradle.org/dependency-verification}"


def read(path):
    """{"group:name:version": {artifact: (sha256, pgp keys)}}; empty if the file is missing."""
    try:
        root = ET.parse(path).getroot()
    except (OSError, ET.ParseError):
        return {}
    result = {}
    for k in root.iter(f"{NS}component"):
        parts = {}
        for a in k.findall(f"{NS}artifact"):
            sha = a.find(f"{NS}sha256")
            keys = sorted(p.get("value", "") for p in a.findall(f"{NS}pgp"))
            parts[a.get("name")] = (sha.get("value") if sha is not None else None, tuple(keys))
        result[f"{k.get('group')}:{k.get('name')}:{k.get('version')}"] = parts
    return result


def trust(path):
    """{(key, group, name, version, regex)} from <trusted-keys>; empty if the file is missing.
    A key with a group regex covers every future package of the group."""
    try:
        root = ET.parse(path).getroot()
    except (OSError, ET.ParseError):
        return set()
    entries = set()
    for k in root.iter(f"{NS}trusted-key"):
        for t in [k] + k.findall(f"{NS}trusting"):
            if t.get("group") is not None:
                entries.add((k.get("id"), t.get("group"), t.get("name") or "", t.get("version") or "",
                             t.get("regex") == "true"))
    return entries


def trust_markdown(old, new):
    added = sorted(new - old)
    if not added:
        return ""
    z = [f"### Newly trusted keys ({len(added)}) — please review", "",
         "| Key | Group | Name | Version | Group regex |", "|---|---|---|---|---|"]
    z += [f"| `{s}` | `{g.replace('|', chr(92) + '|')}` | {n or '*'} | {v or '*'} | {'**YES — applies to every package of the group**' if r else 'no'} |"
          for s, g, n, v, r in sorted(added, key=lambda e: (not e[4], e[1], e[0]))]
    return "\n".join(z + [""])


def compare(old, new):
    new_k = sorted(set(new) - set(old))
    gone_k = sorted(set(old) - set(new))
    changed = []
    for k in sorted(set(old) & set(new)):
        for artifact in sorted(set(old[k]) & set(new[k])):
            (sa, pa), (sn, pn) = old[k][artifact], new[k][artifact]
            if sa and sn and sa != sn:
                changed.append((k, artifact, "checksum", sa, sn))
            elif pa and pn and pa != pn:
                changed.append((k, artifact, "key", ",".join(pa), ",".join(pn)))
    return new_k, gone_k, changed


def markdown(new_k, gone_k, changed, old_k=()):
    z = ["## Checksums: what changed", ""]
    z.append(f"| new | removed | changed checksum/key |\n|---|---|---|\n| {len(new_k)} | {len(gone_k)} | {len(changed)} |")
    z.append("")
    if changed:
        z += ["### Changed for the same version — please review", "", "| Component | File | Kind | old | new |", "|---|---|---|---|---|"]
        z += [f"| `{k}` | `{a}` | {kind} | `{x[:16]}…` | `{y[:16]}…` |" for k, a, kind, x, y in changed]
        z.append("")
    # A group that did not exist before is a new publisher: open instead of folded.
    new_groups = sorted({k.split(":")[0] for k in new_k} - {k.split(":")[0] for k in old_k})
    if new_groups:
        z += [f"### New groups ({len(new_groups)}) — please review", ""]
        z += [f"- `{g}`" for g in new_groups]
        z.append("")
    for title, entries in (("New", new_k), ("Removed", gone_k)):
        if entries:
            z += [f"<details><summary>{title} ({len(entries)})</summary>", ""]
            z += [f"- `{k}`" for k in entries]
            z += ["", "</details>", ""]
    return "\n".join(z)


if __name__ == "__main__":
    old, new = read(sys.argv[1]), read(sys.argv[2])
    print(markdown(*compare(old, new), old_k=old.keys()))
    print(trust_markdown(trust(sys.argv[1]), trust(sys.argv[2])))
