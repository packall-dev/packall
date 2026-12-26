---
"@packall/npm": patch
"@packall/cli": patch
---

Bundling a whole `package-lock.json` or `bun.lock` now includes every version pinned by workspace
members and each version's dependencies. Selecting one Bun member now uses its own pinned versions
when they differ from the hoisted copies.
