#!/usr/bin/env python3
"""Counts the lint findings, names each of them and does not let them grow.

Lint only aborts on errors (app/build.gradle.kts: abortOnError = true,
warningsAsErrors = false), so a growing number of warnings only shows here.
No lint baseline on purpose: a baseline hides existing findings in a file nobody
reads; this tool names every finding, grouped by check id, with count and
locations, and turns red as soon as the total rises.

Reads app/build/reports/lint-results-release.xml, the report AGP writes anyway.
Entries with severity="Warning" count against the upper limit; Error and Fatal are
reported separately, because for them the right number is zero.

Call:    python3 tools/lint-count.py <baselines.json> <lint-results.xml>
Returns: 0 if the warnings stay within the limit and there is no Error/Fatal, else 1.
"""
import json
import os
import sys
import xml.etree.ElementTree as ET


def short_name(path, line=None):
    """File name; for resources with their qualifier folder.

    `values/strings.xml` and `values-de/strings.xml` would otherwise look the same.
    Only when the parent folder itself lies in res/: a finding that points to a
    folder (ObsoleteSdkInt on `mipmap-anydpi-v26`) already ends in the folder.
    """
    parts = path.replace("\\", "/").split("/")
    name = parts[-1] if parts else ""
    if len(parts) >= 3 and parts[-3] == "res":
        name = parts[-2] + "/" + name
    return name + (":" + line if line else "")


# Findings that depend on the calendar, not on this tree: a newer Gradle or library
# release elsewhere would turn every branch red without anyone touching the code.
# They stay visible under their own heading, outside the limit; tools/versions-check.py
# reports the same as its actual job.
VERSION_HINTS = ("AndroidGradlePluginVersion", "NewerVersionAvailable")


def upper_limit(path):
    """The key lintWarnings of tools/baselines.json: the one file of numbers that may only fall."""
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        value = json.load(f).get("lintWarnings")
    return value if isinstance(value, int) else None


def read(path):
    """{severity: [(id, message, [locations])]} from the lint XML."""
    root = ET.parse(path).getroot()
    by_severity = {}
    for k in root.iter("issue"):
        severity = k.get("severity") or "?"
        check_id = k.get("id") or "?"
        text = (k.get("message") or "").strip()
        locations = []
        for loc in k.iter("location"):
            locations.append(short_name(loc.get("file") or "", loc.get("line")))
        by_severity.setdefault(severity, []).append((check_id, text, locations))
    return by_severity


def main(argv):
    if len(argv) != 3:
        print("Usage: lint-count.py <baselines.json> <lint-results.xml>",
              file=sys.stderr)
        return 2
    limit_path, report = argv[1], argv[2]

    # Without the report nothing would be found, and "clean" would be a false claim.
    if not os.path.exists(report):
        print("::error::%s is missing. Without the report nothing can be counted, "
              "and \"0 lint warnings\" would be a false claim. Did the lint step run?"
              % report)
        return 1
    try:
        by_severity = read(report)
    except ET.ParseError as e:
        print("::error::%s is not readable (%s)." % (report, e))
        return 1

    all_warnings = by_severity.get("Warning", [])
    warnings = [w for w in all_warnings if w[0] not in VERSION_HINTS]
    versions = [w for w in all_warnings if w[0] in VERSION_HINTS]
    severe = by_severity.get("Error", []) + by_severity.get("Fatal", [])
    rest = {s: len(v) for s, v in by_severity.items()
            if s not in ("Warning", "Error", "Fatal")}

    print("%s" % report)
    for severity in sorted(by_severity):
        print("  %-13s %d" % (severity, len(by_severity[severity])))

    # By check id AND message: one id (UseKtx) covers several different suggestions,
    # and a single sample message would hide which ones.
    def group(entries):
        g = {}
        for check_id, text, locations in entries:
            key = (check_id, text)
            n, o = g.get(key, (0, []))
            for loc in locations:
                if loc and loc not in o:
                    o.append(loc)
            g[key] = (n + 1, o)
        return g

    groups = group(warnings)
    if groups:
        print("\nWarnings by check id and message:")
        for (check_id, text) in sorted(groups, key=lambda k: -groups[k][0]):
            n, locations = groups[(check_id, text)]
            print("  %3dx %-28s %s" % (n, check_id, ", ".join(locations[:6])
                                       + (" …" if len(locations) > 6 else "")))
            print("       %s" % text)

    if versions:
        print("\nVersion hints (NOT under the limit, see VERSION_HINTS):")
        for check_id, text, locations in versions:
            print("  %-28s %s [%s]" % (check_id, text, ", ".join(locations[:3])))

    line = ["Warnings %d" % len(warnings)]
    if versions:
        line.append("version hints %d (not in the total): %s"
                    % (len(versions),
                       ", ".join(sorted({k for k, _, _ in versions}))))
    if rest:
        line.append("also: " + ", ".join("%s %d" % (s, n) for s, n in sorted(rest.items())))

    # GitHub truncates a single annotation; ten groups per annotation and up to ten
    # annotations per step keep a hundred groups readable.
    group_list = sorted(groups, key=lambda k: -groups[k][0])
    single = []
    for (check_id, text) in group_list:
        n, locations = groups[(check_id, text)]
        single.append("  %dx %s — %s [%s]"
                      % (n, check_id, text[:130],
                         ", ".join(locations[:4]) + (" …" if len(locations) > 4 else "")))

    # Error and Fatal never sit under a warning limit; up to 40 of them are listed,
    # because which ones are missing cannot be guessed from the source.
    if severe:
        hard = ["%d lint finding(s) of severity Error/Fatal; they do not belong "
                "under a limit." % len(severe)]
        for check_id, text, locations in severe[:40]:
            hard.append("  %s — %s [%s]" % (check_id, text[:150], ", ".join(locations[:3])))
        print("::error title=Lint::" + "%0A".join(hard))
        return 1

    limit = upper_limit(limit_path)

    def emit(level):
        """The head as one annotation, the list in blocks of ten after it."""
        print("::%s title=Lint::" % level + "%0A".join(line))
        for i in range(0, len(single), 10):
            block = single[i:i + 10]
            head = "Befunde %d–%d von %d" % (i + 1, i + len(block), len(single))
            print("::%s title=Lint (%s)::" % (level, head) + "%0A".join(block))

    if limit is None:
        line.append("%s holds no upper limit; nothing notices a rise at the moment."
                    % limit_path)
        emit("warning")
        return 0
    if len(warnings) > limit:
        line.insert(1, "Upper limit is %d — exceeded." % limit)
        emit("error")
        return 1
    if len(warnings) < limit:
        line.insert(1, "Upper limit is %d. Fewer than allowed — lower %s to %d "
                       "(only the CI log measures it)."
                       % (limit, limit_path, len(warnings)))
        emit("warning")
        return 0
    line.insert(1, "Upper limit is %d — met exactly." % limit)
    emit("notice")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
