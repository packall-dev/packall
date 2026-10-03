---
"@packall/web": patch
---

A flag and its alias that do not fit on one line now wrap between the two names. In the runner's
form, `--spec-file, --specs-file` used to break as `--spec-file, --specs-` and `file`. The form's
info icons follow the last word of the name, where they used to sit at the far edge of a name that
wrapped.
