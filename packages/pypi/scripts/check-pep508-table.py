"""Checks each answer in test/__fixtures__/pep508.json against Python's `packaging`.

Run after changing the table: python packages/pypi/scripts/check-pep508-table.py
Needs `packaging` 26.3 or later. No test runs it, so a suite without Python stays whole.

A marker's answer in an environment that leaves variables out is checked against every full
environment in the table that agrees with it: `true` or `false` must be what `packaging` says in
each, and `null` must be an answer that differs between them, or one `packaging` cannot give.
"""
import json
import pathlib
import sys
import warnings

import packaging
from packaging.markers import InvalidMarker, Marker, UndefinedComparison, UndefinedEnvironmentName
from packaging.requirements import InvalidRequirement, Requirement
from packaging.specifiers import SpecifierSet
from packaging.utils import canonicalize_name
from packaging.version import Version

if Version(packaging.__version__) < Version("26.3"):
    sys.exit(f"needs packaging 26.3 or later, and this is {packaging.__version__}")

# A string with a backslash is read as a Python literal, which may warn about the escape.
warnings.simplefilter("ignore", SyntaxWarning)
warnings.simplefilter("ignore", DeprecationWarning)

path = pathlib.Path(__file__).parent.parent / "test" / "__fixtures__" / "pep508.json"
table = json.loads(path.read_text(encoding="utf-8"))
environments = table["environments"]
full = [env for env in environments.values() if len(env) == 11]
wrong = []
checked = 0


def check(holds, *what):
    global checked
    checked += 1
    if not holds:
        wrong.append(what)


def answer(marker, environment, extras):
    """`packaging`'s answer, as pip asks it: once without an extra and once for each, any of them holding."""
    try:
        return any(marker.evaluate({**environment, "extra": extra}) for extra in ["", *extras])
    except (UndefinedComparison, UndefinedEnvironmentName):
        return "undefined"


for case in table["markers"]:
    text, name, extras, expected = case["marker"], case["environment"], case["extras"], case["holds"]
    marker = Marker(text)
    environment = environments[name]
    completions = [env for env in full if all(env[key] == value for key, value in environment.items())]
    answers = {str(answer(marker, env, extras)) for env in completions}
    if expected is None:
        check(len(answers) > 1 or answers == {"undefined"}, "decides", text, name, extras, answers)
    else:
        check(answers == {str(expected)}, "answers", text, name, extras, answers, expected)

for text in table["invalidMarkers"]:
    try:
        Marker(text)
        check(False, "reads", text)
    except InvalidMarker:
        check(True)

# Markers `packaging` reads and the table's reader refuses, as no PEP 508 string holds an escape.
for text in table["stricterMarkers"]:
    try:
        Marker(text)
        check(True)
    except InvalidMarker:
        check(False, "refuses", text)

# Markers `packaging` answers and the table's reader leaves to the environment: a comparison of
# two variables, which `packaging` reads as a variable and the other's name.
for text in table["undecidedMarkers"]:
    marker = Marker(text)
    check(all(answer(marker, env, []) in (True, False) for env in full), "undecided", text)

for parts in table["requirements"]:
    text = parts["requirement"]
    try:
        requirement = Requirement(text)
    except InvalidRequirement:
        check(False, "refuses", text)
        continue
    check(canonicalize_name(requirement.name) == parts["name"], "name", text, requirement.name)
    check(
        {canonicalize_name(extra) for extra in requirement.extras} == set(parts["extras"])
        and len(set(parts["extras"])) == len(parts["extras"]),
        "extras",
        text,
        requirement.extras,
    )
    check(requirement.specifier == SpecifierSet(parts["specifier"]), "specifier", text, requirement.specifier)
    check(requirement.url == parts["url"], "url", text, requirement.url)
    marker = None if parts["marker"] is None else Marker(parts["marker"])
    check(requirement.marker == marker, "marker", text, requirement.marker)

for text in table["invalidRequirements"]:
    try:
        Requirement(text)
        check(False, "reads", text)
    except InvalidRequirement:
        check(True)

for what in wrong:
    print(*what)
print(f"packaging {packaging.__version__}: {checked} answers, {len(wrong)} wrong")
sys.exit(1 if wrong else 0)
