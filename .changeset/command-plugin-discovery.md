---
"@packall/cli": minor
---

**Breaking: `pack`, `plugin` and `config` are subcommands.** To bundle a package with one of these
names, use `packall pack NAME` or `--spec=NAME`. `packall plugin list` and `packall plugin show NAME`
describe the installed plugins.
