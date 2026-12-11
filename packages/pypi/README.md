# @packall/pypi

PyPI for packall. A `Registry` backend for `@packall/core` that speaks PyPI's Simple API in
PEP 691 JSON, and PyPI's `Ecosystem`: its spec syntax and its rules for versions, dependencies and a
bundle's files.

The package also installs `pypib`, a command that bundles PyPI packages only.
[`@packall/cli`](https://www.npmjs.com/package/@packall/cli) installs `packall`, which bundles
from every ecosystem packall supports.

```bash
pypib requests==2.32.3 --layout flat
```

`pypib` reads a PEP 508 requirement: a project's name, its extras if any, a PEP 440 specifier and an
environment marker if any, `requests[socks]>=2.31,<3`, or no specifier for the newest final release
that is not yanked. It bundles the files of the version selected that install on the bundle's
interpreters and platforms, each under the name the index served it as: the wheels whose tags fit,
and the sdist. A wheel whose name does not read as a wheel's is kept rather than guessed at, and a
version none of whose files fit is bundled whole, with a warning. It follows each package's
dependencies, with the ones its extras ask for, read from the metadata of a wheel that installs in the environment, its interpreter and under `--platform` its platform, or else of another wheel, or else from its sdist's `PKG-INFO`. With `--file`, it reads a
`pylock.toml` or a `uv.lock`, a `pyproject.toml`, through the lock beside it or above it or else
by its own ranges, or any text as a requirements file.

A bundle installs into each interpreter `--python` names, `3.12`, `3.11,3.12`, `3.10-3.13` or
`cp312`. Without it, each version of a spec installs into each Python from 3.8 to 3.15 that its
compiled wheels serve: an interpreter is left out for it when a package it needs there publishes
wheels tied to an ABI or a platform and none that installs on that interpreter, and a version that
would be left with none keeps every interpreter it was resolved for, with a warning. The run says
which interpreters it left out for each spec, and why. The manifest records the interpreters under `options.python`, with
`options.pythonFrom` saying whether `--python` named them or the default kept them, and each root's
own under its `environments`. `--platform` names the platforms,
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

## PyPI in a command

`@packall/pypi/command` is what a packall command needs from PyPI: `pypiPlugin` and
`pypibCommand`. Build a command of your own with `makeBundleCommand` from `@packall/cli-core`. The
main entry point loads nothing from `@packall/cli-core`, so a program that only talks to an index
does not load the CLI.

The main entry point loads in a browser, and code that needs Node goes under
`@packall/pypi/node`.

## License

MIT
