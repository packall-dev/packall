---
"@packall/cli": minor
---

**`packall` bundles from PyPI.** `packall -e pypi requests==2.32.3` bundles what
`pypib requests==2.32.3` does, and `pypi:requests==2.32.3` names a PyPI package in a run whose
default is npm. `@packall/pypi`'s changelog says what PyPI support covers so far.

A run with npm and PyPI specs fetches each package from its own ecosystem's registry, and builds
no backend for an ecosystem it bundles nothing from. `--registry pypi:<url>` names the PyPI index,
and a bare `--registry` still names the default ecosystem's registry alone. A `--registry` value
for an ecosystem the run bundles nothing from is not used, and the run says so:

```
warning: --registry pypi:https://pypi.example/simple/ is not used: this run bundles no pypi package.
```
