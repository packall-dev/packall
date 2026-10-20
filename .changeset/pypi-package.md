---
"@packall/pypi": minor
---

**New package: `@packall/pypi`, packall's PyPI support.** It installs `pypib`, a command that
bundles PyPI packages only.

```bash
pypib requests==2.32.3 --layout flat
```

`pypib` reads exact pins, `name==version`, and refuses every other PEP 508 form as not supported
yet. It bundles every file the index lists for the pinned version, wheels and sdists, each under
the name the index served it as, and checks each against the sha256 the index published. It does
not follow dependencies yet, and it refuses `--file`. Its `--registry` values are Simple API
indexes: the first is asked, the next only with `--registry-fallback`, and
`https://pypi.org/simple/` without any. `pypib`'s entry file is
published as `@packall/pypi/bin/pypib`.

The main entry exports `PypiEcosystem`, PyPI's `Ecosystem` for `@packall/core`, and the backend:
`make` and `layer` build a `Registry` that reads PEP 691 JSON project pages, configured by
`PypiRegistryOptions`. `parseProjectPage` reads one page into a `Packument`, and `normalizeName`
and `isProjectName` apply PEP 503's and PEP 508's rules for a project name. `@packall/pypi/command`
exports `pypiPlugin`, PyPI's plugin for `@packall/cli-core`'s `makeBundleCommand`, and
`pypibCommand`.
