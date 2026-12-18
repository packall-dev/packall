---
"@packall/cli": minor
"@packall/host": minor
"@packall/core": minor
"@packall/npm": minor
"@packall/pypi": minor
---

Node 20 is no longer supported. It reached end of life in April 2026.

`@packall/cli`, `@packall/host`, `@packall/npm` and `@packall/pypi` declare `engines.node` as
`^22.22.2 || ^24.15 || >=26`, where `@packall/cli` declared `>=20.11.0`. Those are the oldest Node
releases every dependency supports, so an install with `engine-strict` succeeds on any Node in the
range. npm warns when one of these packages installs on a Node outside the range, and refuses under
`engine-strict`. Every package is now built for Node 22, so its output can use syntax Node 20 does
not parse.
