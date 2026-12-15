---
"@packall/cli": minor
---

Inspect installed plugins with `packall plugin list` or `packall plugin show NAME`.
Both accept `--json`. Bundle files together with `--npm:file` and `--pypi:file`.
Use `packall pack plugin` or `--spec=plugin` for a package named after a command.
PyPI use warns by default. Acknowledge it with `--experimental pypi` or require approval
with `--experimental-policy deny`.
