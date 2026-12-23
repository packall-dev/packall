---
"@packall/cli": minor
"@packall/npm": minor
---

A run whose platform-specific files exceed 250 MB asks which platforms to keep, or warns when it
cannot ask. It does neither once `--platform` names the platforms.

`--platform-threshold MB` sets a limit instead. A run whose files are known to exceed it stops before it
assembles the bundle. When a registry gives only upper bounds for some sizes and those alone pass the
limit, the run warns and continues. `--platform-threshold 0` removes the question, the warning and
the limit.
