# @packall/pypi-native

Register `pypiNativePlugin` from `@packall/pypi-native` and provide `layerManagerRunner`
from `@packall/pypi-native/node` in a Node host.
The [example](./examples/bundle.mjs) keeps npm as the default, registers the PyPI engine separately,
and requires explicit approval with `experimentalPolicy: "deny"`.

The main entry exports the plugin, `nativeSettings` and the `ManagerRunner` service.
A runner receives the selected tool, pinned requirements, a workspace and a warning
callback. It prepares a complete `wheels/` directory there. The plugin reads the files
through Effect's filesystem, stages their bytes and releases the workspace. Only the
Node layer starts processes. There is no browser runner for this plugin.

## Try pip and uv

From the repository root, with workspace dependencies installed, put `python` or `python3`
with pip on PATH. If both exist, `python` is used. Pip in user site-packages is ignored, so
check that `python -I -m pip --version` works, or use a virtual environment that has pip.
The second example also requires `uv`. Choose new output directories.

Preparation always downloads from public PyPI. The runner ignores pip and uv
configuration files and `PIP_*` and `UV_*` variables, so a configured private index or
mirror is not used. Each requested name, and each dependency name, is looked up on PyPI.

```sh
pnpm exec turbo run build --filter=@packall/pypi-native
node packages/pypi-native/examples/bundle.mjs pip ../pip-bundle
node packages/pypi-native/examples/bundle.mjs uv ../uv-bundle
```

Each run bundles `markdown-it-py==3.0.0` and its dependency `mdurl`.
To test both tools, run `pnpm --filter @packall/pypi-native run smoke` after building.
The [trial](./test/smoke.mjs) creates temporary bundles. It installs each into a fresh
target with the command from `IMPORT.md`, an initially empty cache and no index, while
configured sources offer decoy wheels. It then imports both packages with system and
user site packages disabled, and checks the rendered link.

Select `pypi-native:markdown-it-py==3.0.0` in `specs`, approve `experimental: ["pypi-native"]`,
and set `options: { "pypi-native": { tool: "pip" } }` or use `tool: "uv"`.
With pip (the default), `pip download` resolves and downloads wheels. With uv,
`uv pip compile` resolves and hashes the pins for that Python, then pip downloads them
with `--require-hashes --no-deps`. Packall validates the staged files and writes the
bundle. Neither runner passes independent expected wheel checksums to Packall.
For both tools, Packall warns that each wheel has no checksum and records
`verified: false` in `bundle-files.json`. This reports Packall's own verification
separately from the installer's checks.

Use numeric release pins such as `name==1.2.3`. All dependencies must have compatible
wheels. Match the offline interpreter, ABI, operating system and CPU to the build machine.
There is no cross-target or source build support. Set `report: "files"`. The default layout
packs the wheels into one archive, and `Layout.Dir` leaves them in a directory. Dry runs,
flat layout and per-spec archives are unsupported.

When pip or uv fails, a warning says whether pip itself, the network, the choice of wheels
or a hash mismatch is the likely cause. A Python that cannot start has its own warning. The
tool's own output is hidden because it can contain proxy credentials. Run the tool directly
to see it.

## Install offline

Copy the bundle to the offline machine and extract it if it is an archive. In a fresh
virtual environment, run one of these commands from the directory containing `wheels/`.
`IMPORT.md` gives the pip command with the bundle's own file names.

```sh
python -m pip install --no-index wheels/markdown_it_py-3.0.0-py3-none-any.whl wheels/mdurl-0.1.2-py3-none-any.whl
uv pip install --offline --no-index wheels/markdown_it_py-3.0.0-py3-none-any.whl wheels/mdurl-0.1.2-py3-none-any.whl
```

Name every wheel rather than passing `--find-links wheels`. The installer then uses
only those files. A `--find-links` directory adds to any sources in the installer's
configuration or environment, so another wheel could be installed in place of a
bundled one.

On Windows, run the command in PowerShell if the bundle has many wheels. `cmd.exe` rejects
a command longer than 8,191 characters.

## License

MIT
