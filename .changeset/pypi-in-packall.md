---
"@packall/cli": minor
---

**`packall` bundles from PyPI.** `packall --experimental pypi -e pypi requests==2.32.3` bundles what
`pypib requests==2.32.3` does, and `pypi:requests==2.32.3` names a PyPI package in a run whose
default is npm. PyPI's own flags carry its prefix, such as `--pypi:python`, which names the
interpreters a PyPI bundle installs into, and `--no-pypi:sdist`. Under `-e pypi`, they also take
the flat spellings `pypib` uses, `--python` and `--no-sdist`. In a run whose default is npm, a
flat PyPI flag is refused with a message naming the prefixed one. `@packall/pypi`'s changelog says
what PyPI support covers so far.

A run with npm and PyPI specs fetches each package from its own ecosystem's registry, and builds
no backend for an ecosystem it bundles nothing from. `--registry pypi:<url>` or
`--pypi:registry <url>` names the PyPI index, and a bare `--registry` still names the default
ecosystem's registry alone. A `--registry` value for an ecosystem the run bundles nothing from is
not used, and the run says so:

```
warning: --registry pypi:https://pypi.example/simple/ is not used: this run bundles no pypi package.
```

`--force-spec` names an archive of its own ecosystem only, and reads a version in that ecosystem's
syntax. In a run whose default is npm, `--force-spec requests` replaces npm's `requests` archive
and leaves PyPI's alone, which `--force-spec pypi:requests==2.32.3` names.

A run that bundles packages from both writes each ecosystem's files into a directory named for
it under `--layout dir`, `single` and `flat`, npm's included: `npm/` and `pypi/`, with
`IMPORT.md` and `bundle-manifest.json` beside them, and a section of `IMPORT.md` for each. Its
`per-spec` archives stay side by side, and a package of an ecosystem other than the default is
named for it as printed, with `+` for the colon a Windows file name cannot hold:
`pypi+requests==2.32.3.tgz`. Its `--dry-run` lists what it would write at the top of `--out`. A
run with npm packages alone writes what it did.
