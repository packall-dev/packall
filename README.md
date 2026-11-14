# packall

Bundle npm packages **and their complete dependency closure** into tarballs you can carry across an air gap and import into a registry on a restricted network.

When a network cannot reach the public registry, `npm install` fails there and someone has to bring the packages in. `packall` resolves each package you name and everything it depends on, and downloads every tarball once. It checks each tarball against the registry's checksum and writes bundles laid out the way a registry serves them, so importing needs no path rewriting. Each bundle carries a manifest that records where every package came from and why it is there.

```bash
packall react@18.2.0 lodash @babel/core@^7
```

- Any number of packages in one run, sharing one deduplicated download. `--all-versions` expands a range to every published version that matches it.
- Reads a `package.json`, an npm, pnpm or bun lockfile (bundling the exact versions it pins), or a reviewable list of approved specs.
- Reads `.npmrc` the way npm does: per-scope registries, credentials and internal CAs.
- A silent network fails with a named error. No wait lasts longer than `--timeout`.
- Temporary files are removed on success, on failure and on Ctrl-C.
- Live progress in a terminal, plain lines in CI, and `--json` for scripts. `--dry-run` shows what a command would pull before anything downloads.

The [documentation](https://packall.vercel.app/docs) covers every workflow, and you can try any command in the [browser runner](https://packall.vercel.app/run) without installing anything.

## Install

```bash
npm i -g @packall/cli   # then: packall …
npm i -g @packall/npm   # npmb …, for npm alone
npx @packall/cli react@18   # or one-shot
```

## Usage

```bash
# One package and everything it needs
packall react@18.2.0

# Several at once, sharing one deduplicated download
packall react@18.2.0 react-dom@18.2.0 @babel/core@^7

# Every published 18.x, each as its own importable tarball
packall --all-versions react@^18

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

[Bundle from a file](https://packall.vercel.app/docs/guides/from-a-file) covers package.json files, lockfiles and spec lists. [Output layouts](https://packall.vercel.app/docs/guides/layouts) covers the four shapes a bundle can take. [Options](https://packall.vercel.app/docs/reference/cli) lists every flag.

## What a bundle holds

```
lodash/-/lodash-4.17.21.tgz
@babel/core/-/core-7.24.0.tgz
bundle-manifest.json
IMPORT.md
```

That path structure is exactly what every `dist.tarball` URL npm publishes looks like, which is why the same tree imports into Artifactory, Nexus and Verdaccio without translation. See [Importing a bundle](https://packall.vercel.app/docs/guides/importing).

## Why the defaults are what they are

**Optional dependencies are included, for every platform.** Packages with native code — `esbuild`, `rollup`, `sharp`, `@parcel/watcher` — publish their binary as a set of per-platform sibling packages and list all of them under `optionalDependencies`. npm installs only the one matching your machine. If you bundle on a Mac and skip the rest, the bundle installs fine on your Mac and fails on the Linux CI box inside the firewall — the only place it actually matters.

Narrow it deliberately with `--platform`, or skip optional deps entirely with `--no-optional`. An OS on its own means every architecture for it, which is usually what you want — and it keeps working when a package later adds an arm64 build:

```bash
packall tsdown --platform win32 --platform linux        # every Windows and Linux binding
packall tsdown --platform linux-x64-musl                # narrower: one arch, one libc
```

**Platform-specific files have a size threshold.** When the platform-specific files come to more than 250 MB, packall asks which platforms to keep. Where it can't ask, it keeps them all and warns. `--platform-threshold N` makes N a limit that refuses the bundle before anything downloads, even under `--yes`, once the sizes it knows exceed N; where only upper bounds cross it, the run warns. `0` removes it. See [the size threshold](https://packall.vercel.app/docs/guides/versions-and-platforms#the-size-threshold).

**Non-optional peer dependencies are followed**, because npm 7+ auto-installs them and will reach for the network if they're missing. `--no-peer` turns that off. See [Versions and platforms](https://packall.vercel.app/docs/guides/versions-and-platforms).

**`--file package.json` includes devDependencies.** If you're pointing this at a package.json, you're almost certainly trying to make that project buildable behind the firewall, and a project without its dev tooling doesn't build. `--prod` excludes them.

**A lockfile beside the package.json is used.** The alternative default is a bundle whose versions are decided by when you happened to run the command, which is the thing this tool exists to stop being a surprise. Nothing about it is silent: the run says which file pinned it, and says so too when it finds none. `--lockfile off` restores range resolution. See [Bundle from a file](https://packall.vercel.app/docs/guides/from-a-file).

**Integrity is verified** against the checksum the registry advertised, and a mismatch fails the run rather than warning. `--no-verify` exists but there's rarely a good reason.

## Registries

`.npmrc` is read the way npm reads it, including per-scope registries, `_authToken`, `_auth` and `username`/`_password` credentials, and the TLS keys an internal CA needs. `--registry <url>` replaces the default registry, `--registry @scope=<url>` sends one scope elsewhere, and `--registry '*=<url>'` replaces every registry the file names. [Private registries](https://packall.vercel.app/docs/guides/private-registries) gives the precedence order, certificate setup, and why a run started from a package script can pick up a different registry.

## Architecture

```
packages/core          the engine — resolution, closure walk, download,
                       verification, layout, archiving. Knows nothing about npm.
packages/npm           npm. The npm-protocol backend, which implements core's
                       Registry service; npm's specs, package.json and
                       lockfiles; and npm's command plugin and the npmb command.
packages/pypi          PyPI. The Simple API backend, PyPI's Ecosystem, its
                       command plugin and the pypib command.
packages/cli-core      what every command shares: argument parsing, input,
                       prompts, progress rendering, summaries.
packages/cli           packall, the command built from every ecosystem.
apps/web               the docs site and the browser runner — `packall` compiled
                       to nothing but layers, running in a tab.
```

The engine reaches the outside world only through services, and a registry is one of them, so the engine is tested against an in-memory registry and the browser runner runs `@packall/cli` itself on browser implementations of the rest. [`notes/requirements.md`](notes/requirements.md) states the properties this rests on: § NFR-1 (registry-agnosticism), § NFR-2 (browser-safe entry points), § NFR-3 (one implementation) and § NFR-7 (testability).

Built on [Effect v4](https://effect.website), TypeScript 7, tsdown, Turborepo, changesets, oxlint and Vitest.

## Development

```bash
pnpm install
pnpm verify
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, the checks, changesets and running the CLI from source.

## License

MIT
