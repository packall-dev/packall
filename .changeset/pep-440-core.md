---
"@packall/core": patch
"@packall/cli-core": patch
---

`Ecosystem.namesVersion` says whether a spec's selector names a version of its package, and
`--force-spec` asks it. By default only an exact selector of that version does, so npm's `--force-spec`
is unchanged.
