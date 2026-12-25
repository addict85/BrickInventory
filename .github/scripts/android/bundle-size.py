#!/usr/bin/env python3
"""The download size of the release bundle for an arm64 phone, held against the reference of main.

Play delivers an app bundle split by ABI: an arm64 phone loads the bundle without the native libraries of
the other ABIs. This counts the compressed bytes of every entry except lib/<other ABI>/ and fails when they
grew by more than --max-growth against the reference (a JSON file from an earlier run on main). The
per-ABI lines show the split works: each ABI's libraries count only for its own phones.

Usage: bundle-size.py <app-release.aab> --reference <ref.json> [--record <out.json>] [--max-growth 0.03]
"""
import argparse
import os
import json
import sys
import zipfile

TARGET = "arm64-v8a"


def sizes(bundle):
    per_abi = {}
    total = 0
    with zipfile.ZipFile(bundle) as z:
        for entry in z.infolist():
            parts = entry.filename.split("/")
            # Bundle layout: <module>/lib/<abi>/<file>.so
            abi = parts[2] if len(parts) > 3 and parts[1] == "lib" else None
            if abi:
                per_abi[abi] = per_abi.get(abi, 0) + entry.compress_size
            total += entry.compress_size
    other = sum(v for k, v in per_abi.items() if k != TARGET)
    return {"bundle": total, TARGET: total - other, "abi": per_abi}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("bundle")
    p.add_argument("--reference", required=True)
    p.add_argument("--record")
    p.add_argument("--max-growth", type=float, default=0.03)
    a = p.parse_args()
    now = sizes(a.bundle)
    print(f"bundle {now['bundle']} bytes, for {TARGET} {now[TARGET]} bytes")
    for abi, n in sorted(now["abi"].items()):
        print(f"  native libraries {abi}: {n} bytes")
    if TARGET not in now["abi"]:
        print(f"::error::the bundle carries no {TARGET} libraries")
        return 1
    try:
        with open(a.reference, encoding="utf-8") as f:
            ref = json.load(f)
    except (OSError, ValueError):
        ref = None
    failed = False
    if ref is None:
        print("no reference yet: this run only records")
    else:
        allowed = ref[TARGET] * (1 + a.max_growth)
        growth = now[TARGET] / ref[TARGET] - 1
        print(f"reference {ref[TARGET]} bytes ({ref.get('sha') or 'unknown'}), growth {growth:+.2%}, at most {a.max_growth:.0%}")
        if now[TARGET] > allowed:
            print(f"::error::{TARGET} download grew by {growth:.2%} (from {ref[TARGET]} to {now[TARGET]} bytes)")
            failed = True
    if a.record and not failed:
        now["sha"] = os.environ.get("GITHUB_SHA")
        with open(a.record, "w", encoding="utf-8") as f:
            json.dump(now, f, indent=2)
            f.write("\n")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
