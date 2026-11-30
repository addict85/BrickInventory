#!/usr/bin/env python3
"""Mutation score per module from pitest's mutations.xml, as a Markdown table for the CI summary.

    python3 tools/mutation-score.py core-security core-network

Exit 1 if a module has no report: a pitest run that produced nothing must not read as a score.
"""
import os
import sys
import xml.etree.ElementTree as ET


def score(module):
    report = os.path.join(module, 'build', 'reports', 'pitest', 'mutations.xml')
    if not os.path.exists(report):
        return None
    mutations = list(ET.parse(report).getroot().iter('mutation'))
    killed = sum(1 for m in mutations if m.get('detected') == 'true')
    covered = sum(1 for m in mutations if m.get('status') != 'NO_COVERAGE')
    return killed, covered, len(mutations)


def main(modules):
    # Test strength (killed among covered) is what the build demands; the score counts all mutants.
    print('| Modul | getötet | erreicht | Mutanten | Teststärke | Punktzahl |')
    print('|---|---:|---:|---:|---:|---:|')
    missing = []
    for module in modules:
        r = score(module)
        if r is None:
            missing.append(module)
            continue
        killed, covered, total = r
        print(f'| {module} | {killed} | {covered} | {total} | {100 * killed // max(covered, 1)} % | {100 * killed // max(total, 1)} % |')
    for module in missing:
        print(f'{module}: no pitest report (build/reports/pitest/mutations.xml)', file=sys.stderr)
    return 1 if missing or not modules else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
