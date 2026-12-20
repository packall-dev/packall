# @packall/pypi-native

Use the experimental `pypiNativePlugin` from `@packall/pypi-native/node` in a Node host.
The [example](./example.mjs) keeps npm as the default, registers the PyPI engine separately,
and requires explicit approval with `experimentalPolicy: "deny"`. The CLI and browser
keep their existing plugins.

## Try pip and uv

From the repository root, with workspace dependencies installed, put `python` with pip
on PATH. The second example also requires `uv`. Both need access to PyPI during preparation.
Choose new output directories.

```sh
pnpm exec turbo run build --filter=@packall/pypi-native
node packages/pypi-native/example.mjs pip ../pip-bundle
node packages/pypi-native/example.mjs uv ../uv-bundle
```

Each run bundles `markdown-it-py==3.0.0` and its dependency `mdurl`. It then installs
from the bundle into a fresh temporary target with caches disabled and no index,
imports both packages with system and user site packages disabled, and renders a link.
The bundle remains after the test.

Select `pypi-native:markdown-it-py==3.0.0` in `specs`, approve `experimental: ["pypi-native"]`,
and set `options: { "pypi-native": { tool: "pip" } }` or use `tool: "uv"`.
With pip (the default), `pip download` resolves and downloads wheels. With uv,
`uv pip compile` resolves and hashes the pins for that Python, then pip downloads them
with `--require-hashes --no-deps`. Packall validates the staged files and writes the
bundle. Since the plugin supplies no independent wheel checksums to Packall, expect
checksum warnings in the files report.

Use numeric release pins such as `name==1.2.3`. All dependencies must have compatible
wheels. Match the offline interpreter, ABI, operating system and CPU to the build machine.
There is no cross-target or source build support. Use `report: "files"` and `Layout.Dir`
for the shared wheel directory. Dry runs, flat layout and per-spec archives are unsupported.

## Install offline

Copy the bundle to the offline machine. In a fresh virtual environment, run one of
these commands from the directory containing `wheels/`. Both installers look there
for the root and its dependencies.

```sh
python -m pip --disable-pip-version-check install --no-cache-dir --no-index --find-links wheels markdown-it-py==3.0.0
uv pip install --offline --no-cache --no-index --find-links wheels markdown-it-py==3.0.0
```
