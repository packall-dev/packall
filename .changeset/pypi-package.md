---
"@packall/pypi": minor
---

**New package: `@packall/pypi`, packall's PyPI support.** It installs `pypib`, a command that
bundles PyPI packages only.

```bash
pypib requests==2.32.3 --layout flat
```

`pypib` reads a project's name with a PEP 440 specifier, `requests>=2.31,<3`, or without one for
the newest final release that is not yanked, or a prerelease under `--include-prerelease`. A spec is
a PEP 508 requirement, so it may name extras, `requests[socks]==2.32.3`, whose dependencies are then
bundled too, and its specifier may be in parentheses. A spec with an environment marker is refused as
not supported yet. A direct reference, `name @ url`, is refused, since no index serves it, and
`requests@2.32.3` suggests `requests==2.32.3`. It bundles every file the index
lists for the version selected, wheels and sdists, each under
the name the index served it as, and checks each against the sha256 the index published. It
refuses `--file`. Its `--registry` values are Simple API indexes: the first is asked, the next
only with `--registry-fallback`, and `https://pypi.org/simple/` without any. `pypib`'s entry file
is published as `@packall/pypi/bin/pypib`.

`pypib` follows each package's `Requires-Dist`, so `pypib requests==2.32.3` bundles requests,
certifi, charset-normalizer, idna and urllib3. A version's dependencies are read from the first of
its files that can say, its wheels before its sdists. A wheel is read through the PEP 658
`.metadata` file the index serves beside it, or else through byte-range requests for its
`METADATA`, the first of which asks for no more of the file than the size the index gives. An sdist
is read from its `PKG-INFO`, which counts only from `Metadata-Version` 2.2 and while `Requires-Dist` is not `Dynamic`. A `.metadata` file and a downloaded sdist are checked
against the sha256 the index gives for them before they are read. A version none of whose files can
say is bundled with a warning that its dependencies were not.

A version specifier takes its newest release that is not yanked, and a prerelease only where PEP 440
admits one. A specifier that pins one version, `==1.2.0` or `===1.2.0`, takes a yanked one when no
other satisfies it. Spellings PEP 440 calls equal, such as `1.0-RC1` and `1.0rc1`, are one version
with all their files, and `==1.0` also takes `1.0.0` or `1.0+cpu`. `===` compares against every
spelling a version's files use. Two limits apply. A version with a number of more than 15 significant
digits outside its local part, or one PEP 440 cannot read, is selected only by a `===` that spells it.
`===` takes letters, digits and `.!+_*-` only. `--force-spec` takes a bare name or a pin.

A dependency's environment marker is evaluated as PEP 508 says, with the extras its package was
asked for, by a spec or by another dependency, and with no interpreter or platform chosen yet. A
dependency whose marker cannot hold, such as `extra == 'socks'` when no spec or dependency asks for
`socks`, is not followed. One whose marker holds in every environment is required. One the
interpreter or platform decides is followed, and the run carries on without it when it cannot be
resolved. A `Requires-Dist` line whose marker does not read is not a requirement, and is skipped without a
warning. A direct reference,
`name @ url`, is named in a warning and skipped.

The main entry exports `PypiEcosystem`, PyPI's `Ecosystem` for `@packall/core`, and the backend:
`make` and `layer` build a `Registry` that reads PEP 691 JSON project pages, configured by
`PypiRegistryOptions`, whose `headers` go on every request, from the host's `HttpClient` and `Crypto`. `parseProjectPage` reads one page
into a `ProjectPage`: a `Packument` whose versions carry `PypiPackageMetadata`, the files the page
reports a `.metadata` file for, with that file's digests, and the size the page gives each file. An
edge carries its extras, marker and direct reference as `PypiEdgeMetadata`. `normalizeName` and
`isProjectName` apply PEP 503's and PEP 508's rules for a project name. `@packall/pypi/command`
exports `pypiPlugin`, PyPI's plugin for `@packall/cli-core`'s `makeBundleCommand`, and
`pypibCommand`.
