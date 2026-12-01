#!/usr/bin/env python3
"""Counts the warnings of the compilation and does not let them grow.

Not allWarningsAsErrors: that aborts on the first warning, also on one from generated
code (Hilt, KSP) nobody here can fix, and a rule that needs exceptions right away is
none. This tool counts, names every warning and turns red as soon as the number rises.

What counts:
  Kotlin   lines starting with "w: " (kotlinc) and Gradle's problem reports of Kotlin 2.x
  KSP      the same with "[ksp]" in them, a heading of their own (mostly generated code)
  Java     lines with ": warning:" (javac)
  Gradle   single deprecations, or the summary line if warning.mode is not `all`
  Lint     from app/build/reports/lint-results-release.xml if present (not in the total)

Call:    python3 tools/warnings-count.py <baselines.json> <log> [<log> …]
Returns: 0 if the total stays within the limit, else 1.
"""
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

LINT_REPORT = "app/build/reports/lint-results-release.xml"
GRADLE_PROPERTIES = "gradle.properties"

# "w: file:///path/File.kt:12:7 text": the runner's working directory changes per run and
# is cut off; line and column stay, they tell two real occurrences in one file apart.
LOCATION = re.compile(r"^w:\s*(?:file://)?(\S*?)(:\d+:\d+)?\s+(.*)$")
JAVA_LOCATION = re.compile(r"^(\S+?)(:\d+)?:\s*warning:\s*(.*)$")

# Kotlin 2.x reports test compilation warnings through Gradle's problems API, the
# location three lines later as "Location: /path/File.kt:53".
PROBLEM = re.compile(r"Problem found: Kotlin compiler: (\w+) \(id: kotlin:compiler:warning:\w+\)")
PROBLEM_LOCATION = re.compile(r"^\s*Location:\s*(\S+?)(:\d+)?\s*$")

# A single Gradle deprecation, worded as in Gradle's DeprecationMessageBuilder.java.
DEPRECATED = re.compile(
    r"has been deprecated|is scheduled to be removed in Gradle"
    r"|will fail with an error in Gradle")


def warnings(lines):
    """(kotlin, ksp, java, gradle) as lists of (location, text), each place ONCE.

    Several logs are read and `lintRelease` compiles again, so the same warning at the
    same place appears twice. A warning belongs to a place in the source, not to a
    Gradle call: the key is file + line + column + text.
    """
    seen = set()
    kotlin, ksp, java, gradle = [], [], [], []
    problem = None
    for z in lines:
        z = z.rstrip("\r\n")
        p = PROBLEM.search(z)
        if p:
            problem = p.group(1)
            continue
        if problem and PROBLEM_LOCATION.match(z):
            m = PROBLEM_LOCATION.match(z)
            key = ("kotlin", os.path.basename(m.group(1)), m.group(2) or "", problem)
            if key not in seen:
                seen.add(key)
                kotlin.append((os.path.basename(m.group(1)), problem))
            problem = None
            continue
        if z.startswith("w: "):
            m = LOCATION.match(z)
            if m:
                where, place, text = os.path.basename(m.group(1)), m.group(2) or "", m.group(3)
            else:
                where, place, text = "", "", z[3:]
            key = ("kotlin", where, place, text)
            if key in seen:
                continue
            seen.add(key)
            (ksp if "[ksp]" in z else kotlin).append((where, text))
        elif ": warning:" in z:
            m = JAVA_LOCATION.match(z)
            if m:
                where, place, text = os.path.basename(m.group(1)), m.group(2) or "", m.group(3)
            else:
                where, place, text = "", "", z.split(": warning:", 1)[1].strip()
            key = ("java", where, place, text)
            if key in seen:
                continue
            seen.add(key)
            java.append((where, text))
        elif "Deprecated Gradle features were used in this build" in z:
            # One state of the build, however many calls report it. With
            # org.gradle.warning.mode=all it should not appear; still counted, so that
            # resetting the mode does not go unnoticed.
            if ("gradle", "", "", "summary-line") in seen:
                continue
            seen.add(("gradle", "", "", "summary-line"))
            gradle.append(("", "Deprecated Gradle features were used in this "
                               "build (summary line: warning.mode is not "
                               "`all`, the single messages are missing)"))
        elif DEPRECATED.search(z):
            # Gradle deduplicates per call only, and this build calls it three times.
            text = z.strip()
            key = ("gradle", "", "", text)
            if key in seen:
                continue
            seen.add(key)
            gradle.append(("", text))
    return kotlin, ksp, java, gradle


def lint_warnings():
    if not os.path.exists(LINT_REPORT):
        return None
    try:
        root = ET.parse(LINT_REPORT).getroot()
    except ET.ParseError:
        return None
    return sum(1 for k in root.iter("issue") if k.get("severity") == "Warning")


def upper_limit(path):
    """The key compileWarnings of tools/baselines.json: the one file of numbers that may only fall."""
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as f:
        value = json.load(f).get("compileWarnings")
    return value if isinstance(value, int) else None


def main(argv):
    if len(argv) < 3:
        print("Usage: warnings-count.py <baselines.json> <log> [<log> …]",
              file=sys.stderr)
        return 2
    limit_path, logs = argv[1], argv[2:]

    lines = []
    read = []
    for p in logs:
        if os.path.exists(p):
            with open(p, encoding="utf-8", errors="replace") as f:
                lines += f.readlines()
            read.append(p)

    # Without a log nothing would be found, and "clean" would be a false claim.
    if not read:
        print("::error::No log found (%s). Without a log nothing can be counted, "
              "and \"0 warnings\" would be a false claim." % ", ".join(logs))
        return 1

    kotlin, ksp, java, gradle = warnings(lines)
    lint = lint_warnings()

    # With warning.mode=all and not a single deprecation found, either there is none
    # left (fine) or DEPRECATED no longer matches Gradle's wording; named, not red.
    mode_all = False
    if os.path.exists(GRADLE_PROPERTIES):
        for z in open(GRADLE_PROPERTIES, encoding="utf-8"):
            z = z.split("#", 1)[0].strip()
            if z.replace(" ", "") == "org.gradle.warning.mode=all":
                mode_all = True
    if mode_all and not gradle:
        print("::warning title=Gradle-Veraltungen::org.gradle.warning.mode "
              "is `all`, but NO single deprecation was found. Either there is "
              "none left (then this is right), or the patterns in DEPRECATED no "
              "longer match Gradle's wording (then this tool reports clean "
              "without having measured).")
    total = len(kotlin) + len(ksp) + len(java) + len(gradle)

    print("Logs: %s (%d lines)" % (", ".join(read), len(lines)))
    for name, entries in (("Kotlin", kotlin), ("KSP", ksp), ("Java", java),
                          ("Gradle", gradle)):
        print("  %-7s %d" % (name, len(entries)))
    print("  %-7s %s" % ("Lint", "—" if lint is None else lint))
    print("  %-7s %d  (without lint)" % ("Total", total))

    # Grouped by TEXT, not by (file, text): the same message at forty places is one
    # finding with forty locations.
    counted = {}
    for where, text in kotlin + ksp + java + gradle:
        n, locations = counted.get(text, (0, []))
        if where and where not in locations:
            locations.append(where)
        counted[text] = (n + 1, locations)

    def fold(text):
        n, locations = counted[text]
        at = ", ".join(locations[:3]) + (" …" if len(locations) > 3 else "")
        return n, at

    if counted:
        print("\nIn detail:")
        for text in sorted(counted, key=lambda t: -counted[t][0]):
            n, at = fold(text)
            print("  %3dx %s\n        %s" % (n, text, at or "—"))

    limit = upper_limit(limit_path)

    # The annotation always carries the list: a number alone says THAT something is
    # there, and the log is often out of reach.
    line = ["Kotlin %d, KSP %d, Java %d, Gradle %d, total %d"
            % (len(kotlin), len(ksp), len(java), len(gradle), total)]
    if lint is not None:
        line.append("Lint warnings: %d (not in the total)" % lint)
    for text in sorted(counted, key=lambda t: -counted[t][0])[:15]:
        n, at = fold(text)
        line.append("  %dx %s%s" % (n, text[:260], (" [" + at + "]") if at else ""))
    if len(counted) > 15:
        line.append("  … and %d more kinds, complete in the log."
                    % (len(counted) - 15))

    if limit is None:
        line.append("%s holds no upper limit; nothing notices a rise at the moment."
                    % limit_path)
        print("::warning title=Warnungen::" + "%0A".join(line))
        return 0
    if total > limit:
        line.insert(1, "Upper limit is %d — exceeded." % limit)
        print("::error title=Warnungen::" + "%0A".join(line))
        return 1
    if total < limit:
        line.insert(1, "Upper limit is %d. Fewer than allowed — lower %s to %d "
                       "(only the CI log measures it)."
                       % (limit, limit_path, total))
        print("::warning title=Warnungen::" + "%0A".join(line))
        return 0
    line.insert(1, "Upper limit is %d — met exactly." % limit)
    print("::notice title=Warnungen::" + "%0A".join(line))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
