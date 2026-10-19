---
"@packall/pypi": minor
---

**New package: `@packall/pypi`, PyPI for packall.** Its main entry point loads in a browser, and
code that needs Node is under `@packall/pypi/node`. It depends on `@packall/core`, peer-depends on
`effect@~4.0.0` and declares `engines.node` as `^22.22.2 || ^24.15 || >=26`, as `@packall/npm`
does.
