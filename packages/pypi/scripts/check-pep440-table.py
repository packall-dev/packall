"""Checks each answer in test/__fixtures__/pep440.json against Python's `packaging`.

Run after changing the table: python packages/pypi/scripts/check-pep440-table.py
Needs `packaging` 26.3 or later, whose answers for `>` and for prereleases the table holds: an older
one reports answers wrong that are right. No test runs it, so a suite without Python stays whole.
"""
import json
import pathlib
import sys

import packaging
from packaging.specifiers import InvalidSpecifier, SpecifierSet
from packaging.version import Version

if Version(packaging.__version__) < Version("26.3"):
    sys.exit(f"needs packaging 26.3 or later, and this is {packaging.__version__}")

path = pathlib.Path(__file__).parent.parent / "test" / "__fixtures__" / "pep440.json"
table = json.loads(path.read_text(encoding="utf-8"))
wrong = []
checked = 0


def check(holds, *what):
    global checked
    checked += 1
    if not holds:
        wrong.append(what)


order = [Version(version) for version in table["order"]]
for older, newer in zip(order, order[1:]):
    check(older < newer, "order", older, newer)
for a, b in table["equal"]:
    check(Version(a) == Version(b), "equal", a, b)
for a, b in table["distinct"]:
    check(Version(a) != Version(b), "distinct", a, b)
for text, admits, refuses in table["matches"]:
    specifier = SpecifierSet(text)
    for version in admits:
        check(specifier.contains(version, prereleases=True), "admits", text, version)
    for version in refuses:
        check(not specifier.contains(version, prereleases=True), "refuses", text, version)
for text in table["invalid"]:
    try:
        SpecifierSet(text)
        check(False, "reads", text)
    except InvalidSpecifier:
        check(True)
for text, versions in table["selects"]:
    found = sorted(SpecifierSet(text).filter(table["selectFrom"]), key=Version, reverse=True)
    check(found == versions, "selects", text, found, versions)

for what in wrong:
    print(*what)
print(f"packaging {packaging.__version__}: {checked} answers, {len(wrong)} wrong")
sys.exit(1 if wrong else 0)
