---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/core": minor
"@packall/npm": minor
"@packall/registry-npm": minor
---

Node 20 is no longer supported. It reached end of life in April 2026.

`@packall/cli`, `@packall/cli-core` and `@packall/npm` declare `engines.node` as
`^22.22.2 || ^24.15 || >=26`, where `@packall/cli` declared `>=20.11.0`. Those are the oldest
releases their dependencies accept, so an install with `engine-strict` succeeds on any Node in the
range. npm warns when it installs one of them on a Node outside it, and refuses under
`engine-strict`. Every package is now built for Node 22, so its output can use syntax Node 20 does
not parse.
