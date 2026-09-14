---
"@packall/cli": patch
---

Fix a crash at startup after a fresh `npm install` or `npx`. `@effect/platform-node-shared` is now a
direct dependency pinned to the same `4.0.0-beta.103` as `effect`, so npm no longer resolves it to a
later prerelease that imports modules this `effect` version does not have.
