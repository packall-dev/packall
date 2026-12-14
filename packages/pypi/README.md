# @packall/pypi

PyPI for packall. A `Registry` backend for `@packall/core` that speaks PyPI's Simple API in
PEP 691 JSON or PEP 503 HTML, and PyPI's `Ecosystem`: its spec syntax and its rules for versions, dependencies and a
bundle's files.

The package also installs `pypib`, a command that bundles PyPI packages only.
[`@packall/cli`](https://www.npmjs.com/package/@packall/cli) installs `packall`, which bundles
from every ecosystem packall supports. PyPI support is experimental: `pypib` prints a notice on
every run, and `packall` bundles from PyPI only with `--experimental pypi`.

```bash
npm install -g @packall/pypi
pypib requests==2.32.3 --python 3.12 --layout flat --out ./wheels
```

`pypib` reads PEP 508 requirements, including extras, version specifiers and markers. Quote
requirements such as `'requests[socks]>=2.31,<3'` when passing them to a shell. A bare name
selects the newest final release that has not been yanked. `--include-prerelease` also lets
prereleases qualify.

Copy `wheels` to the target. In a Python 3.12 environment, run
`python -m pip install --no-index --find-links ./wheels requests==2.32.3`.
Other layouts include a local [Simple API index](https://packall.vercel.app/docs/guides/layouts#pypi).

The bundle preserves filenames and keeps wheels for the selected interpreters and platforms.
A target without a wheel can require an sdist. The command warns about build requirements,
which you must supply separately. `--no-sdist` fails instead. It reads dependencies,
including extras, from a compatible wheel's metadata when available. It then tries other wheels
and finally source distributions with usable `PKG-INFO`.

Pass `--file` a requirements file, `pyproject.toml`, `pylock.toml` or `uv.lock`. For a
`pyproject.toml`, the command looks for locks beside it and in parent directories before
resolving ranges.

Use `--python` to target interpreters, for example `3.12`, `3.11,3.12`, `3.10-3.13` or
`cp312`. Without it, each version of a spec is bundled for each Python from 3.8 to 3.15 that its
compiled wheels serve: an interpreter is left out for it when a package it needs there publishes
wheels tied to an ABI or a platform and none that installs on that interpreter, and a version that
would be left with none keeps every interpreter it was resolved for, with a warning. The run says
which interpreters it left out for each spec, and why. The manifest records the interpreters under `options.python`, with
`options.pythonFrom` saying whether they came from `--python`, `requires-python` or the default.
Each root also lists its own `environments`. `--platform` names the platforms,
`linux-x64` or `win32` as for npm, or a wheel's own platform tag, `manylinux_2_28_x86_64`, read as
the machine that tag names. Each interpreter is resolved on its own, and under `--platform` on each
platform on its own: a version is selected for it
only when one of its files installs there, by the file's own `requires-python` and, for a wheel,
its tags, so a bundle can hold one version of a project for 3.9 and another for 3.13, and a spec no
version of which installs on an interpreter is not bundled for it. Within one interpreter, where pip installs one version of
each project, a project several dependencies reach also gets the newest version that satisfies all
of them. When none satisfies the ones that are required, that interpreter is left out for the spec,
with a warning, and the run fails when the spec is left out of every one.

A marker is evaluated with the extras asked for and with what the environment tells: the
interpreter's version, its implementation for a `cp` tag, and under `--platform` what the platform
tells, such as `sys_platform`, `platform_system`, `os_name` and, where one spelling is all a
machine reports, `platform_machine`. A dependency whose marker cannot hold there, such as
`extra == 'socks'` when nothing asks for `socks`, is left out. One whose marker the environment
does not decide, such as one on the platform without `--platform`, is bundled, and the run carries
on without it when it cannot be resolved. A
spec's marker decides the interpreters the spec is resolved for in the same way. A direct reference,
`name @ url`, which no index serves, is refused as a spec, and a dependency that is one is named in a
warning and skipped.

Two limits on PEP 440 apply. A version with a number of more than 15 significant digits outside its
local part is selected only by a `===` that spells it, as is one PEP 440 cannot read. `===` takes
letters, digits and `.!+_*-` only.

## Indexes and specs

`--registry` takes a Simple API URL. Use a mirror accessible without a login. The command
rejects embedded credentials and does not discover settings from pip or uv.

`new PypiEcosystem().parseSpec("requests==2.32.3")` returns a plain `SpecParse`.
Check `_tag` for `Parsed` (with `spec`) or `Invalid` (with `reason`). For prefixed input,
use [core's `parseSpec`](https://packall.vercel.app/docs/core/versions/next/integration#bundle-something)
with an ecosystem router. It returns an Effect `Result`.

## PyPI as a plugin

`@packall/pypi/plugin` is PyPI as a browser-safe `@packall/plugin` engine plugin for
`@packall/host`: `pypiPlugin` and its reusable scoped settings preset `pypiSettings` (`indexes`,
`python` and `sdist`).

## PyPI in a command

`@packall/pypi/command` is what a packall command needs from PyPI: `pypiPlugin` and
`pypibCommand`. Build a command of your own with `makeBundleCommand` from `@packall/cli-core`.
The main entry point, `/plugin` and `/node` load nothing from `@packall/cli-core`, so a program
that only talks to an index or runs through `@packall/host` does not load the CLI.

The main entry point and `/plugin` load in a browser. `@packall/pypi/node` currently has no
exports.

## License

MIT
