---
"@packall/pypi": minor
---

**New package: `@packall/pypi`, packall's experimental PyPI support.** It installs `pypib`, which
bundles PyPI packages with their dependencies:

```bash
pypib requests==2.32.3 --layout flat
```

- Specs are PEP 508 requirements, with extras and environment markers.
- `--file` reads a `pyproject.toml`, `uv.lock`, `pylock.toml` or requirements file.
- `--python` and `--platform` choose the interpreters and platforms to resolve for. Without
  `--python`, a bundle covers each Python from 3.8 to 3.15 that a spec's compiled wheels serve.
- `--registry` takes any Simple API index that needs no authentication.
- A release with no matching wheel is bundled as an sdist, with a warning that names what pip needs
  to build it. `--no-sdist` fails instead.
- `pip` installs a bundle offline from its files or its PEP 503 index. `IMPORT.md` gives the command.

Libraries can import `PypiEcosystem` and the registry backend from `@packall/pypi`, and PyPI's plugin
from `@packall/pypi/plugin` or `@packall/pypi/command`. The package requires Node
`^22.22.2 || ^24.15 || >=26` and `effect@~4.1.2` as a peer.
