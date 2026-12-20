---
"@packall/npm": patch
"@packall/cli": patch
---

Bundling one pnpm workspace member now excludes peers used only by other members.
Bundling the whole lockfile keeps each member's peers and downloads each package version once.
