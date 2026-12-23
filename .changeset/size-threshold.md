---
"@packall/cli": minor
"@packall/npm": minor
---

A run whose platform-specific files exceed 250 MB asks which platforms to keep, or warns when it
cannot ask. `--platform-threshold MB` turns the size into a limit that stops the run before it
downloads anything, and `--platform-threshold 0` removes both.
