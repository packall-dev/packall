---
"@packall/cli": minor
---

Inspect installed plugins with `packall plugin list` or `packall plugin show NAME`.
Both accept `--json`. Bundle files together with `--npm:file` and `--pypi:file`.
The first positional argument, even after flags, names a subcommand when it is `pack`, `plugin`
or `config`: `packall --quiet plugin` runs `plugin`. To bundle a package with one of these names,
use `packall pack NAME` or `--spec=NAME`, or give it after another package, as in
`packall lodash plugin`.
