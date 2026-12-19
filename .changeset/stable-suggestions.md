---
"@packall/npm": patch
"@packall/cli": patch
---

When a version is not found, the error suggests the most recent stable versions. Earlier releases
listed only prereleases for a package such as `ms`, whose latest versions are nightly builds.
Prereleases are still suggested with `--include-prerelease`, when you ask for one, or when the
package has no stable version.
