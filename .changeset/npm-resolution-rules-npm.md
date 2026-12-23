---
"@packall/npm": minor
---

**Breaking: the backend returns `@packall/core`'s new manifest shape.** `parsePackument` gives each
version `edges`, `metadata` and one file in `dists`, and `tarballUrl` takes that file as its second
argument.

`NpmEcosystem` is npm's `Ecosystem` for `@packall/core`. `selectVersions` no longer reads a
`maxVersions` of zero or less as no limit, and `parseInputFile` no longer reads a list of specs.
