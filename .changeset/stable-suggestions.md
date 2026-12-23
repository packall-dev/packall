---
"@packall/npm": patch
"@packall/cli": patch
---

When a version is not found, the error suggests the most recent stable versions, where it could list
only prereleases. It still suggests prereleases with `--include-prerelease`, when you ask for one, or
when the package has no stable version.
