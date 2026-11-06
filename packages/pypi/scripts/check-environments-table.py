"""Checks each answer in test/__fixtures__/environments.json against Python's `packaging`.

Run after changing the table: python packages/pypi/scripts/check-environments-table.py
Needs `packaging` 26.3 or later. No test runs it, so a suite without Python stays whole.

`--python` names a release series, `3.12`, and for a `cp` tag CPython alone. So a marker's answer
is checked against every full environment that interpreter stands for: patch releases 0, 4 and 99
of the series and each patch the marker names with those on either side, CPython and, for a plain
version, PyPy, each on Linux, Windows and macOS.

A file's `requires-python` admits the series when `packaging` admits one of its patch releases
from 0 to 99, as pip checks it against the interpreter's version. A marker's `true` or `false`
must be what `packaging` says in each of those environments, and `null` must be an answer that
differs between them, or one `packaging` cannot give.
"""
import json
import pathlib
import re
import sys

import packaging
from packaging.markers import Marker, UndefinedComparison, UndefinedEnvironmentName
from packaging.specifiers import InvalidSpecifier, SpecifierSet
from packaging.version import Version

if Version(packaging.__version__) < Version("26.3"):
    sys.exit(f"needs packaging 26.3 or later, and this is {packaging.__version__}")

path = pathlib.Path(__file__).parent.parent / "test" / "__fixtures__" / "environments.json"
table = json.loads(path.read_text(encoding="utf-8"))
wrong = []
checked = 0

PLATFORMS = [
    {"os_name": "posix", "platform_machine": "x86_64", "platform_release": "6.8.0",
     "platform_system": "Linux", "platform_version": "#1 SMP", "sys_platform": "linux"},
    {"os_name": "nt", "platform_machine": "AMD64", "platform_release": "10",
     "platform_system": "Windows", "platform_version": "10.0.19045", "sys_platform": "win32"},
    {"os_name": "posix", "platform_machine": "arm64", "platform_release": "23.6.0",
     "platform_system": "Darwin", "platform_version": "Darwin Kernel Version 23.6.0",
     "sys_platform": "darwin"},
]


def check(holds, *what):
    global checked
    checked += 1
    if not holds:
        wrong.append(what)


def environments(python, marker_text):
    """Every full environment an interpreter named as `--python` names it stands for."""
    cpython = python.startswith("cp")
    series = f"{python[2]}.{python[3:]}" if cpython else python
    implementations = [("cpython", "CPython", None)] + ([] if cpython else [("pypy", "PyPy", "7.3.17")])
    named = {int(patch) for patch in re.findall(re.escape(series) + r"\.(\d+)", marker_text)}
    patches = {0, 4, 99} | {near for patch in named for near in (patch - 1, patch, patch + 1) if near >= 0}
    for patch in sorted(patches):
        full = f"{series}.{patch}"
        for name, platform_implementation, version in implementations:
            for platform in PLATFORMS:
                yield {
                    **platform,
                    "implementation_name": name,
                    "implementation_version": version or full,
                    "platform_python_implementation": platform_implementation,
                    "python_full_version": full,
                    "python_version": series,
                }


def answer(marker, environment):
    """`packaging`'s answer as pip asks it of a requirement with no extra."""
    try:
        return marker.evaluate({**environment, "extra": ""})
    except (UndefinedComparison, UndefinedEnvironmentName):
        return "undefined"


for case in table["requiresPython"]:
    specifier = SpecifierSet(case["requiresPython"])
    series = case["python"]
    admits = any(Version(f"{series}.{patch}") in specifier for patch in range(100))
    check(admits == case["admits"], "requires-python", case["requiresPython"], series, admits)

# Values pip ignores, so a file that gives one installs on any interpreter.
for text in table["invalidRequiresPython"]:
    try:
        SpecifierSet(text)
        check(False, "reads", text)
    except InvalidSpecifier:
        check(True)

for case in table["markers"]:
    marker = Marker(case["marker"])
    answers = {str(answer(marker, env)) for env in environments(case["python"], case["marker"])}
    expected = case["holds"]
    if expected is None:
        check(len(answers) > 1 or answers == {"undefined"}, "decides", case["marker"], case["python"], answers)
    else:
        check(answers == {str(expected)}, "answers", case["marker"], case["python"], answers, expected)

for what in wrong:
    print(*what)
print(f"packaging {packaging.__version__}: {checked} answers, {len(wrong)} wrong")
sys.exit(1 if wrong else 0)
