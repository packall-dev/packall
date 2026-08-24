---
"@packall/core": minor
"@packall/cli": minor
---

Add `--layout flat`, which writes every package tarball into one directory with nothing
nested — for tooling that globs `*.tgz` rather than walking a registry tree.

File names keep the scope, by the same rule as a per-spec archive: `@types-node@20.0.0.tgz`.
The registry file name drops it, which would put `@types/node` and `node` at the same path;
nothing reads the name on import, since `npm publish` takes a package's name and version from
the `package.json` inside the tarball. The tarballs themselves are the registry's own,
unmodified.
