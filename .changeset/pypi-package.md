---
"@packall/pypi": minor
---

**New package: `@packall/pypi`, packall's PyPI support.** It installs `pypib`, a command that
bundles PyPI packages only. `pypib --version`, the bundle manifest and a newly written `IMPORT.md`
identify `pypib` and the version of `@packall/pypi`.

```bash
pypib requests==2.32.3 --layout flat
```

`pypib` reads a project's name with a PEP 440 specifier, such as `'requests>=2.31,<3'`, or without one for
the newest final release that is not yanked, or a prerelease under `--include-prerelease`. A spec is
a PEP 508 requirement, so it may name extras, `requests[socks]==2.32.3`, whose dependencies are then
bundled too, and its specifier may be in parentheses. A spec's environment marker,
`"tomli; python_version < '3.11'"`, limits the interpreters it is bundled for. A direct reference,
`name @ url`, is refused, since no index serves it, and `requests@2.32.3` suggests
`requests==2.32.3`. It bundles the wheels of the version selected whose tags fit the bundle's
interpreters and platforms, each under the name the index served it as. With verification enabled, it checks each file that has a supported
digest from the index. Its
`--registry` values are Simple API indexes, read in PEP 691 JSON or in the PEP 503 HTML an index
serves instead: the first is asked, the next
only with `--registry-fallback`, and `https://pypi.org/simple/` without any. `pypib`'s entry file
is published as `@packall/pypi/bin/pypib`.

`pypib` follows each package's `Requires-Dist`, so `pypib requests==2.32.3` bundles requests,
certifi, charset-normalizer, idna and urllib3. A version's dependencies for an interpreter are read
from the first of its files that can say: its wheels that install there, its other wheels, then its
sdists. A wheel is read through the PEP 658
`.metadata` file the index serves beside it, or else through byte-range requests for its
`METADATA`, the first of which asks for no more of the file than it holds, by the size the
index gives or, where it gives none, the size the file's host reports. An sdist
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

A bundle installs into each interpreter `--python` names, `3.12`, `3.11,3.12`, `3.10-3.13`, or
`cp312` for CPython alone. Without it, each version of a spec installs into each Python from 3.8 to 3.15
that its compiled wheels serve: an interpreter is left out for it when a package it needs there
publishes wheels tied to an ABI or a platform and none that installs on that interpreter, on the platform under `--platform`, and a version that would be left with none keeps every interpreter it was resolved for, with a warning. The run says before it starts that it narrows them, and after it resolves which it left out for each spec, and why. The manifest
records the interpreters kept under `options.python`, where they came from under
`options.pythonFrom`, `--python` or `default`, and each spec's own under `roots[].environments`. The
command printed to run again does not name the ones the default kept. `--platform` names the
platforms by the names it takes for npm, `linux-x64`, `linux-x64-musl`, `win32` or `darwin-arm64`,
or by a wheel's own platform tag, `manylinux_2_28_x86_64`, which it reads as the machine that tag
names, and the manifest records them under `options.platforms`. Each interpreter is resolved on its
own, and under `--platform` on each platform on its own, as `Python 3.12 on linux-x64`: a version
is selected for it only when one of its files installs there, by the file's own
`requires-python` and, for a wheel, by its tags. An sdist counts as installing on every platform,
though building it there may not succeed, so a release gives way to an older one only when no wheel
fits and it has no sdist whose `requires-python` admits the interpreter. A bundle holds a version's sdist only for an interpreter on a platform none of its wheels
serves on CPython, and warns about each, naming the package, those interpreters and the sdist's
`[build-system].requires`, or `setuptools>=40.8.0` for one that declares no build system, or why
they could not be read. packall does not bundle them. `--no-sdist` fails such a run instead,
naming the same, and the manifest records the choice under `options.sdist`.
`PypiEcosystemOptions.sdist` is the option, and the backend's `buildRequirements` reads an
sdist's build requirements, from the download its `PKG-INFO` took where it took one. A bundle can hold one version of a project for Python 3.9 and
another for 3.13, and a spec no version of which installs on an interpreter is not bundled for it. Within one interpreter a project several
dependencies reach also gets the newest version that
satisfies all of them, read as one specifier set, beside each one's best match. A dependency of a
version pip would not install there does not count. When no version satisfies the ones that are
required, the spec is not bundled for that interpreter, with a warning naming each and its best
match, and the run fails when the spec is bundled for no interpreter. Choices that go round in a
circle warn rather than fail, and so do dependencies only some platforms install, where
`--platform` does not decide them.

A dependency's environment marker is evaluated as PEP 508 says, with the extras its package was
asked for, by a spec or by another dependency, and with what the environment tells: the
interpreter's version, its patch releases where all of them answer alike, its implementation for a
`cp` tag, and under `--platform` the platform's `sys_platform`, `platform_system`, `os_name` and,
where one spelling is all a machine reports, `platform_machine`. A dependency whose marker cannot
hold there, such as `extra == 'socks'` when no spec or dependency asks for `socks`, is not
followed. One whose marker holds wherever the environment runs is required. One the environment
does not decide is followed, and the run carries on without it when it cannot be resolved. A `Requires-Dist` line whose marker does not read is not a requirement, and is skipped without a
warning. A direct reference,
`name @ url`, is named in a warning and skipped.

`--layout flat` writes every file into one directory, for `pip install --no-index --find-links`.
Every other layout holds a PEP 503 index under `simple/`, for `pip install --index-url`: a page
for each project beside its files, and a root page linking each project's, every link relative
and carrying the file's `requires-python` and its sha256, or another digest pip checks, where the
index published one. A `per-spec` archive is named for its
package as PyPI writes it, `requests==2.32.3.tgz`. The bundle's `IMPORT.md` gives the pip command
for its layout.

The main entry exports `PypiEcosystem`, PyPI's `Ecosystem` for `@packall/core`, and the backend.
`new PypiEcosystem().parseSpec("requests==2.32.3")` returns a `SpecParse` with the parsed
requirement or the reason it is invalid. `make` and `layer` build a `Registry` that reads project
pages in PEP 691 JSON or PEP 503 HTML, asking for JSON first, configured by
`PypiRegistryOptions`, from the host's `HttpClient` and `Digest`. The backend sets its own
`Accept` and `Range` headers. `parseProjectPage` reads one JSON page
into a `ProjectPage`: a `Packument` whose versions carry `PypiPackageMetadata`, the files the page
reports a `.metadata` file for, with that file's digests, and the size the page gives each file. An
edge carries its extras, marker and direct reference as `PypiEdgeMetadata`. `normalizeName` and
`isProjectName` apply PEP 503's and PEP 508's rules for a project name. `parsePythonTargets` reads
`--python` into the `PythonTarget`s `PypiEcosystemOptions.python` takes,
`PypiEcosystemOptions.platforms` takes `--platform` as `@packall/core` reads it, and
`PYTHON_VERSIONS` lists the interpreters a bundle installs into without it. `@packall/pypi/command`
exports `pypiPlugin`, PyPI's plugin for `@packall/host/cli`'s `makeBundleCommand`, and
`pypibCommand`.

A wheel built for a platform counts toward the size threshold, under each platform its tags name,
as `PypiEcosystem.filePlatforms` gives them, at the size its page gives. The backend's `size` asks
for a file its page gives no size, with a one-byte ranged request. The size a project page gives a file becomes its dist's `size`.
A refusal over `--platform-threshold`, and the warning over the default, suggest naming fewer
interpreters with `--python`.

`--file` reads a PEP 751 `pylock.toml` or a `uv.lock` by content and bundles the versions they
pin. A `pylock.toml`'s every package is a root, with its marker. A `uv.lock`'s roots are the
dependencies of its projects on disk, each extra and, unless `--prod` is given, each development
group, and a dependency on a workspace member, or on a project from git, a path or a URL, is
followed to that project's own. A package pinned
from version control, a directory or a URL is named in a warning and skipped. `--file
pyproject.toml` finds the `pylock.toml` or `uv.lock` beside it or in a directory above it, takes a
workspace member's dependencies alone from a `uv.lock` above it, and fails when it finds both. A
lock missing one of the `[project].dependencies` without a marker, a direct reference or a
`[tool.uv.sources]` entry fails the run. With no lock, a `pyproject.toml` resolves its own ranges:
`[project].dependencies`, every extra, every group in `[dependency-groups]` unless `--prod` is
given, and `[build-system].requires`, with a warning for the dependencies `[project].dynamic`
leaves to the build backend. One with no dependencies of its own, such as a workspace
root, fails without a lock, or under `--lockfile off`. `--lockfile` takes `pylock` and `uv`. A
lock's markers are evaluated, and its wheels kept, for the interpreters and platforms the run
resolves for. Without `--python`, the `requires-python` of a `pyproject.toml`, a `pylock.toml` or
a `uv.lock` narrows the interpreters, the run says so, and the manifest records `requires-python`
under `options.pythonFrom`.

A requirements file can have any name. It holds one PEP 508 requirement per line. `-r` adds
another file's requirements and `-c` narrows the versions of packages already in the closure.
Both paths are relative to the file that names them. A file whose
every requirement is pinned with `==` and `--hash` reads as a lock with no edges, and a package's
files are kept only where a hash the index publishes for them matches one its line lists, in an
environment where the file installs and the line's marker holds, and a version none of whose files
matches fails the run. A pin with no sha256
hash, a malformed `--hash`, or a pin a constraint without a marker excludes is refused. A
constraint whose marker a platform decides applies only under `--platform`, and a
`requires-python` that admits no default interpreter is a warning. `-e`, a path, a URL, a direct
reference, the index options and any other option are warnings, with a URL's credentials masked.
A requirement whose marker holds for none of the run's environments is skipped, with a note. A list of specs written `name@1.0` is not read as one.
No lockfile pins a requirements file, so
`--lockfile` with a manager or a path is refused.

A `poetry.lock` or a `pdm.lock` is refused, naming the locks that are read. A `Pipfile`, a
`Pipfile.lock`, Python code or a `.py` file such as a `setup.py`, and a `pyproject.toml` whose dependencies only
Poetry declares are refused, each naming the command that writes a file `pypib` reads.
`PypiEcosystemOptions.dev` turns off the development groups of a `uv.lock` or a `pyproject.toml`.
`PypiEcosystemOptions.requiresPython`, `constraints` and `hashes` take what a file says, and
`PypiEcosystem.includedFiles` names the files a requirements file includes.
