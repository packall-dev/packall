---
"@packall/cli": minor
---

Inspect installed plugins with `packall plugin list` or `packall plugin show NAME`.
Both accept `--json`. Bundle files together with `--npm:file` and `--pypi:file`.
A package named `pack`, `plugin` or `config` given first needs `packall pack NAME` or
`--spec=NAME`. In any later position it is read as a package.
