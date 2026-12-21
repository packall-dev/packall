# packall

Bundle npm and PyPI packages with their dependencies for installation on a restricted network.

`packall` resolves each package you name, follows its dependencies, and shares staged files across bundles. It checks downloads against the checksums the registry provides. An npm bundle can be imported into a registry, and a PyPI bundle can be installed with pip. Each bundle carries a manifest that records where its files came from and why they are there.

```bash
packall react@18.2.0 lodash "@babel/core@^7"
```

- Any number of packages in one run, sharing one deduplicated download. `--all-versions` expands a range to every published version that matches it.
- Reads a `package.json`, an npm, pnpm or bun lockfile (bundling the exact versions it pins), or a reviewable list of approved specs.
- Reads Python requirements, `pyproject.toml`, `pylock.toml` and `uv.lock`.
- Reads `.npmrc` the way npm does: per-scope registries, credentials and internal CAs.
- A silent network fails with a named error. `--timeout` limits the wait for response headers.
- Temporary files are removed on success, on failure and on Ctrl-C.
- Live progress in a terminal, plain lines in CI, and `--json` for scripts. `--dry-run` shows what a command would bundle.

The [documentation](https://packall.vercel.app/docs) covers every workflow, and you can try all three bundling commands in the [browser runner](https://packall.vercel.app/run) without installing anything.

## Install

This checkout describes `next`. The npm commands below show the package names for the
upcoming release. Until those packages are published, [run the local builds](CONTRIBUTING.md#working-on-the-code).
Use the [released CLI docs](https://packall.vercel.app/docs/cli) with a published version.

```bash
npm i -g @packall/cli   # then: packall …
npm i -g @packall/npm   # npmb …, for npm alone
npm i -g @packall/pypi  # pypib …, for PyPI alone
npx @packall/cli react@18   # or one-shot
```

## Usage

`packall` defaults to npm. `--ecosystem` (`-e`) chooses the default for specs and `--file`.
Use `npm:` or `pypi:` on a spec to override it. Only `packall` mixes ecosystems.
The fixed commands accept their own prefix and have no `--ecosystem` flag. PyPI support is
experimental: `packall` warns unless you pass `--experimental pypi`, and `pypib` prints a
notice on every run.

```bash
npmb ms@2.1.3 --dry-run
pypib requests==2.32.3 --python 3.12 --layout flat --out ./wheels
packall --experimental pypi ms@2.1.3 pypi:requests==2.32.3 --pypi:python 3.12 --layout dir --out ./mixed
```

The last command writes `mixed/npm/` and `mixed/pypi/simple/` alongside a shared
manifest and import guide. [Choosing an ecosystem](https://packall.vercel.app/docs/guides/ecosystems)
covers prefixes and archive names.

```bash
# One package and everything it needs
packall react@18.2.0

# A PyPI package and its dependencies for Python 3.12
packall --experimental pypi -e pypi requests==2.32.3 --python 3.12

# Several at once, sharing one deduplicated download
packall react@18.2.0 react-dom@18.2.0 "@babel/core@^7"

# Every published 18.x, each as its own importable tarball
packall --all-versions "react@^18"

# Everything a project depends on, dev tooling included
packall --file package.json

# ...production dependencies only
packall --file package.json --prod

# A curated list, one spec per line
packall --spec-file packages.txt

# Exactly what CI installed, straight from the lockfile
packall --file pnpm-lock.yaml

# Check before committing to the download
packall --dry-run --file package.json
```

[Bundle from a file](https://packall.vercel.app/docs/guides/from-a-file) covers package.json files, lockfiles and spec lists. [Output layouts](https://packall.vercel.app/docs/guides/layouts) covers the four shapes a bundle can take. [Options](https://packall.vercel.app/docs/cli/versions/next/reference/cli) lists every flag.

## What an npm bundle holds

```
lodash/-/lodash-4.17.21.tgz
@babel/core/-/core-7.24.0.tgz
bundle-manifest.json
IMPORT.md
```

These paths match the npm registry layout. See [Importing a bundle](https://packall.vercel.app/docs/guides/importing) for Artifactory, Nexus and Verdaccio, and [Output layouts](https://packall.vercel.app/docs/guides/layouts#pypi) for installing a PyPI bundle with pip.

## npm defaults

**Optional dependencies are included, for every platform.** Packages with native code — `esbuild`, `rollup`, `sharp`, `@parcel/watcher` — publish their binary as a set of per-platform sibling packages and list all of them under `optionalDependencies`. npm installs only the one matching your machine. If you bundle on a Mac and skip the rest, the bundle installs fine on your Mac and fails on the Linux CI box inside the firewall — the only place it actually matters.

Narrow it deliberately with `--platform`, or skip optional deps entirely with `--no-optional`. An OS on its own means every architecture for it, which is usually what you want — and it keeps working when a package later adds an arm64 build:

```bash
packall tsdown --platform win32 --platform linux        # every Windows and Linux binding
packall tsdown --platform linux-x64-musl                # narrower: one arch, one libc
```

**Platform-specific files have a size threshold.** When the platform-specific files come to more than 250 MB, packall asks which platforms to keep. Where it can't ask, it keeps them all and warns. `--platform-threshold N` makes N a limit that refuses the bundle before assembly, even under `--yes`, once the sizes it knows exceed N. When only upper bounds cross it, the run warns. `0` removes it. See [the size threshold](https://packall.vercel.app/docs/guides/versions-and-platforms#the-size-threshold).

**Non-optional peer dependencies are followed**, because npm 7+ auto-installs them and will reach for the network if they're missing. `--no-peer` turns that off. See [Versions and platforms](https://packall.vercel.app/docs/guides/versions-and-platforms).

**`--file package.json` includes devDependencies.** If you're pointing this at a package.json, you're almost certainly trying to make that project buildable behind the firewall, and a project without its dev tooling doesn't build. `--prod` excludes them.

**By default, packall looks beside `package.json` and then in parent directories for a lockfile.** It reports which file pinned the run. If it finds no lockfile or the ancestor lockfile it finds does not cover the workspace member, packall reports that and resolves ranges fresh. `--lockfile off` skips the search. See [Bundle from a file](https://packall.vercel.app/docs/guides/from-a-file).

**Integrity is verified** against the checksum the registry advertised, and a mismatch fails the run rather than warning. `--no-verify` exists but there's rarely a good reason.

## Registries

`.npmrc` is read the way npm reads it, including per-scope registries, `_authToken`, `_auth` and `username`/`_password` credentials, and the TLS keys an internal CA needs. `--registry <url>` replaces the default registry, `--registry npm:@scope=<url>` sends one scope elsewhere, and `--registry '*=<url>'` replaces every registry the file names. [Private registries](https://packall.vercel.app/docs/guides/private-registries) gives the precedence order, certificate setup, and why a run started from a package script can pick up a different registry.

For PyPI, `--registry` takes the URL of a Simple API index. In a run that defaults to npm, use `--registry pypi:https://mirror.example/simple/` to configure the PyPI index.

## Architecture

```
packages/core          the engine — resolution, closure walk, download,
                       verification, layout, archiving. Knows nothing about npm.
packages/npm           npm. The npm-protocol backend, which implements core's
                       Registry service; npm's specs, package.json and
                       lockfiles; and npm's command plugin and the npmb command.
packages/pypi          PyPI. The Simple API backend, PyPI's Ecosystem, its
                       command plugin and the pypib command.
packages/npm-native    an experimental plugin in which an installed npm, pnpm,
                       Bun or UPM pins the graph and Packall downloads the
                       original archives. Its /node entry runs the manager.
packages/registry-npm  compatibility exports of @packall/npm and its /node entry.
packages/plugin        plugin definitions, settings and the Transport service
                       contract. Plugins can use them without importing the host.
packages/host          plugin registration, configuration, command parsing and runtime adapters.
packages/cli           packall, the command built from every ecosystem.
apps/web               the docs site and the browser runner, which runs the three
                       commands in a tab.
```

The engine reaches the outside world only through services, and a registry backend is one of them, so the engine is tested against an in-memory registry and the browser runner runs the three commands on browser implementations of the rest. [`notes/requirements.md`](notes/requirements.md) states the properties this rests on: § NFR-1 (registry-agnosticism), § NFR-2 (browser-safe entry points), § NFR-3 (one implementation) and § NFR-7 (testability).

Built on [Effect v4](https://effect.website), TypeScript 7, tsdown, Turborepo, changesets, oxlint and Vitest.

## Development

```bash
pnpm install
pnpm run verify
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, the checks, changesets and running the CLI from source.

## License

MIT
