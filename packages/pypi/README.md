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

`pypib` reads a PEP 508 requirement: a project's name, its extras if any, and a PEP 440 specifier,
`requests[socks]>=2.31,<3`, or no specifier for the newest final release that is not yanked. It
bundles every file the index lists for the version selected, each under the name the index served
it as. It follows each package's dependencies, read from its wheel's metadata or its sdist's
`PKG-INFO`, with the ones its extras ask for. It reads no input file.

A dependency's environment marker is evaluated with the extras asked for and with no interpreter or
platform chosen yet. A dependency whose marker cannot hold, such as `extra == 'socks'` when nothing
asks for `socks`, is left out. One whose marker the interpreter or platform decides is bundled, and the run carries on
without it when it cannot be resolved. A spec with a marker is refused for now, and so is a direct
reference, `name @ url`, which no index serves. A dependency that is one is named in a warning and
skipped.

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
