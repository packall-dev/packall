---
"@packall/cli": minor
"@packall/core": minor
"@packall/registry-npm": minor
---

Node 20 is no longer supported. It reached end of life in April 2026.

`@packall/cli` declares `engines.node` as `^22.22.2 || ^24.15 || >=26`, where it was
`>=20.11.0`. Those are the oldest releases its dependencies accept, so an install with
`engine-strict` succeeds on any Node in the range. npm warns when it installs the package on a
Node outside it, and refuses under `engine-strict`. All three packages are now built for Node 22,
so their output can use syntax Node 20 does not parse.
