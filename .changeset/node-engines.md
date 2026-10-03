---
"@packall/cli": minor
"@packall/core": minor
"@packall/registry-npm": minor
---

Node 20 is no longer supported. It reached end of life in April 2026.

`@packall/cli` declares `engines.node` as `^22.18 || ^24.11 || >=26`, where it was `>=20.11.0`.
npm warns when it installs the package on a Node outside that range, and refuses under
`engine-strict`. All three packages are now built for Node 22, so their output can use syntax
Node 20 does not parse.
