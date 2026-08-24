# packall

Bundle npm packages **and their complete dependency closure** into tarballs you can carry across an air gap and import into a registry on a restricted network.

A rebuild of [`arti-bundle`](https://www.npmjs.com/package/arti-bundle) with some improvements.

```bash
npmb react@18.2.0 lodash @babel/core@^7
```

## What changed

|                     | `arti-bundle`                            | `packall`                                                                                                 |
| ------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Multiple packages   | One at a time                            | Any number in one run, deduplicated                                                                       |
| Version ranges      | One version at a time                    | `--all-versions` expands a range to every published match                                                 |
| Progress            | None                                     | Live spinner, bar, counts, byte totals, ETA — and a plain mode for CI                                     |
| No network          | Hangs indefinitely                       | Preflight check counting towards its deadline, then a named error — nothing waits longer than `--timeout` |
| Working directory   | Bundles in place, leaves debris on crash | Scoped temp dir, removed on success, failure **and** Ctrl-C                                               |
| From a package.json | Not supported                            | `--file package.json`, or a spec-per-line list file                                                       |
| From a lockfile     | Not supported                            | npm, pnpm and bun lockfiles bundle the exact versions they pin                                            |
| Registry-agnostic   | Undocumented                             | The registry is a service interface; the npm-protocol backend is one implementation                       |

Plus: SHA-512 verification of every tarball, a `bundle-manifest.json` audit trail, per-scope registries and `.npmrc` credentials, and a `--dry-run` that tells you what a command would pull before you commit to the download.

## Install

```bash
npm i -g @packall/cli   # then: packall … or npmb …
npx @packall/cli react@18   # or one-shot
```

## Usage

```bash
# One package and everything it needs
npmb react@18.2.0

# Several at once, sharing one deduplicated download
npmb react@18.2.0 react-dom@18.2.0 @babel/core@^7

# Every published 18.x, each as its own importable tarball
npmb --all-versions react@^18

# Everything a project depends on, dev tooling included
npmb --file package.json

# ...production dependencies only
npmb --file package.json --prod

# A curated list
npmb --file packages.txt

# Exactly what CI installed, straight from the lockfile
npmb --file pnpm-lock.yaml

# Check before committing to the download
npmb --dry-run --file package.json
```

### Lockfiles

A range resolves to whatever is newest at the moment you run the command. That's the right answer for "make this project installable offline", and the wrong one for "bundle what CI actually installed" — between the two runs, `^1.2.0` quietly became `1.9.0`.

So a lockfile beside your package.json is used by default:

```
$ npmb --file package.json

  pinned by ./pnpm-lock.yaml (pnpm, lockfileVersion 9.0)
```

`package-lock.json` (v1, v2 and v3), `npm-shrinkwrap.json`, `pnpm-lock.yaml` (v5, v6 and v9) and `bun.lock` are all read, and — like everything else `--file` takes — the format is detected from the content, not the name. You can also pass one directly with `--file`, in which case no detection is involved at all.

| `--lockfile`           |                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `detect` **(default)** | Find the nearest lockfile at or above the package.json. Says which one it used; says so too when it finds none. |
| `off`                  | Never look. Resolve every range fresh.                                                                          |
| `npm` · `pnpm` · `bun` | Require that manager's lockfile, and fail if it isn't there.                                                    |
| _a path_               | Use exactly that file.                                                                                          |

**In a monorepo it walks up, and scopes to the member you asked for.** `packages/core/package.json` has no lockfile of its own; the one that pins it is at the repository root, and that file pins every other member too. So the search climbs the tree, and the parse then takes only that member's dependencies — `importers["packages/core"]` for pnpm, `packages["packages/core"]` for npm, `workspaces["packages/core"]` for bun:

```
$ npmb --file ./packages/core/package.json

  pinned by ./pnpm-lock.yaml (pnpm, lockfileVersion 9.0, workspace packages/core)
```

The nearest level wins, so a package with its own lockfile is never overruled by the root's. If the lockfile found upstairs turns out not to cover that package at all, detection says so and falls back to ranges; asked for explicitly, it's an error naming the members the file _does_ record.

Under `--interactive` you're asked whether to pin, and the reproducible command printed at the end names the file by path rather than saying `detect` — so pasting it into CI reproduces _this_ bundle, not whatever happens to sit beside the package.json there.

**A pinned run is pinned all the way down.** Every transitive edge is resolved through the lockfile too, never re-resolved against the registry. That's the whole point: pinning only the top level and letting `tslib@^2` be resolved fresh underneath would put a version in the bundle that nobody installed.

**Gaps are reported, never filled in with a guess.** If a required dependency isn't pinned, if the package.json declares something the lockfile doesn't have, or if the registry no longer serves a pinned version, the run fails and names every affected package at once. Silently falling back to a range is exactly the mismatch the lockfile was there to prevent. Entries that genuinely can't come from a registry — `workspace:`, `file:`, git dependencies — are reported as warnings and skipped, as they are everywhere else.

`bun.lockb` (bun's pre-1.2 binary format) can't be read; the error tells you to run `bun install --save-text-lockfile`. yarn isn't supported yet, and is named as such rather than failing as an unparseable spec list.

### Spec lists

The third shape `--file` accepts is a plain list — one spec per line, using exactly the syntax you would type as arguments:

```
# What we are cleared to import this quarter
ms@2.1.3
semver@^7.6.0        // pinned by security review
@babel/code-frame@^7

typescript@next
```

`#` and `//` comments are allowed, full-line or trailing, and blank lines are ignored. If a line will not parse, the error names the line number rather than just the bad spec.

This is usually the better fit for a restricted network: the file is a reviewable record of what was approved, it lives in version control next to the change that introduced it, and re-running it reproduces the same bundle.

**The shape is detected from the content, not the extension.** A lockfile is recognised as one, a file starting with `{` is read as a package.json, and anything else is read as a list. So `--file deps.json`, `--file specs.txt` and `--file approved-packages` all do the obvious thing.

### Output layouts

`--layout per-spec` **(default)** — one tarball per requested package, each with its own complete closure. Shared dependencies repeat, so the total is larger, but every tarball imports, rolls back and hands off on its own.

`--layout single` — one tarball for everything, deduplicated. Smallest output and a single import step; all-or-nothing to roll back.

`--layout dir` — the unpacked tree, ready for `jf rt upload` or rsync.

`--layout flat` — every tarball in one directory, nothing nested, for tooling that globs `*.tgz` rather than walking a registry tree. File names keep the scope (`@types-node@20.11.0.tgz`), which the registry file name drops — nothing reads the name on import, since `npm publish` takes a package's name and version from inside its tarball, and keeping it means `@types/node` and `node` cannot land on the same file.

If you don't pass `--layout`, you are asked once — but only when it would actually matter: more than `--layout-threshold` archives (default 20), or duplication of 2x or worse. Transitive dependencies inflating the entry count is not a reason to ask; a handful of packages pulling in hundreds of distinct dependencies is just what a dependency tree looks like. In CI, behind a pipe, or with `--yes`, the default stands and nothing blocks.

### Inside a bundle

```
lodash/-/lodash-4.17.21.tgz
@babel/core/-/core-7.24.0.tgz
bundle-manifest.json
IMPORT.md
```

That path structure is exactly what every `dist.tarball` URL npm publishes looks like, which is why the same tree imports into Artifactory, Nexus and Verdaccio without translation.

`bundle-manifest.json` lists every package with its integrity string, source URL, size, and _why_ it's there (`root:react@18.2.0`, `prod:scheduler@0.23.0`, `optional:esbuild@0.21.5`) — the audit trail a security review will ask for.

### Importing

```bash
tar -xzf react-18.2.0.tgz -C ./bundle
jf rt upload "bundle/(**)" "npm-local/{1}" --flat=false
```

Or publish each tarball individually to any npm registry:

```bash
find ./bundle -name '*.tgz' -exec npm publish --registry <url> {} \;
```

## Why the defaults are what they are

**Optional dependencies are included, for every platform.** Packages with native code — `esbuild`, `rollup`, `sharp`, `@parcel/watcher` — publish their binary as a set of per-platform sibling packages and list all of them under `optionalDependencies`. npm installs only the one matching your machine. If you bundle on a Mac and skip the rest, the bundle installs fine on your Mac and fails on the Linux CI box inside the firewall — the only place it actually matters.

Narrow it deliberately with `--platform`, or skip optional deps entirely with `--no-optional`. An OS on its own means every architecture for it, which is usually what you want — and it keeps working when a package later adds an arm64 build:

```bash
npmb tsdown --platform win32,linux        # every Windows and Linux binding
npmb tsdown --platform linux-x64-musl     # narrower: one arch, one libc
```

`windows`, `macos` and `osx` are accepted and corrected to `win32` and `darwin`. An unrecognised OS is rejected rather than quietly matching nothing, since a bundle missing every binding is the exact failure this is here to prevent.

**Non-optional peer dependencies are followed**, because npm 7+ auto-installs them and will reach for the network if they're missing. `--no-peer` turns that off.

**`--file package.json` includes devDependencies.** If you're pointing this at a package.json, you're almost certainly trying to make that project buildable behind the firewall, and a project without its dev tooling doesn't build. `--prod` excludes them.

**A lockfile beside the package.json is used.** The alternative default is a bundle whose versions are decided by when you happened to run the command, which is the thing this tool exists to stop being a surprise. Nothing about it is silent: the run says which file pinned it, and says so too when it finds none. `--lockfile off` restores range resolution.

**Integrity is verified** against the checksum the registry advertised, and a mismatch fails the run rather than warning. `--no-verify` exists but there's rarely a good reason.

## Registries and credentials

`.npmrc` is read the way npm reads it — `./.npmrc`, then `$NPM_CONFIG_USERCONFIG`, then `~/.npmrc` — including per-scope registries, `_authToken`, `_auth`, and `username`/`_password`, with `${VAR}` expansion.

```ini
registry=https://artifactory.corp/api/npm/npm-remote/
@acme:registry=https://artifactory.corp/api/npm/npm-local/
//artifactory.corp/api/npm/:_authToken=${NPM_TOKEN}
```

**TLS comes from the same file:** `strict-ssl`, `cafile` and `ca`/`ca[]` are honoured, which is what an internal CA usually needs. Prefer pointing `cafile` at your CA bundle over `strict-ssl=false` — the second one turns verification off for the whole run.

```ini
cafile=/etc/ssl/certs/corp-root-ca.pem
```

`NODE_EXTRA_CA_CERTS` works too, since Node loads it into the trust store before anything here runs.

Override with `--registry <url>` or `--npmrc <path>`. The registry is settled highest-first from `--registry`, then `npm_config_registry` in the environment, then `--npmrc`, `$NPM_CONFIG_USERCONFIG`, `./.npmrc` and `~/.npmrc`.

**Watch the environment when running from a package script.** `npm run` and `pnpm run` export `npm_config_registry`, which outranks `--npmrc` — so a script-invoked run can quietly use your package manager's registry and report `not found on https://registry.npmjs.org/` with a `.npmrc` that looks right. That is npm's own precedence (environment beats config files); `--registry` outranks it.

## All options

```
Arguments
  SPEC...                    lodash, react@18.2.0, @babel/core@^7, typescript@next

Input
  -f, --file PATH            package.json (bundles its dependencies), a lockfile, or a spec-per-line list
      --prod                 with --file <package.json>, skip devDependencies
      --lockfile MODE        detect a sibling lockfile (default) · off · npm|pnpm|bun · or a path

Output
  -o, --out DIR              output directory (default: the current directory)
      --layout KIND          per-spec (default) | single | dir | flat
      --layout-threshold N   switch to --layout single above N archives, or at 2x
                             duplication, without asking (omit to be asked at 20; 0 does neither)
      --archive-name NAME    base name for --layout single (default "bundle")
      --force                replace existing output files (--no-force refuses)
      --force-spec SPEC      always replace these specs, whatever --force says
  -i, --interactive          choose platforms and layout from what was resolved
      --print-absolute-path  report full paths rather than ones relative to cwd
      --json                 machine-readable summary on stdout

Selection
      --all-versions         bundle every published version matching a range
      --max-versions N       with --all-versions, keep the N newest
      --include-prerelease   let prereleases satisfy ranges
      --no-optional          don't follow optionalDependencies
      --no-peer              don't follow peerDependencies
      --platform LIST        restrict optional deps, e.g. win32,linux or linux-x64 (default: all)

Registry
  -r, --registry URL         registry to fetch from (default: your .npmrc)
      --npmrc PATH           explicit .npmrc
      --rewrite-tarball-host fetch tarballs from --registry, not the returned URL
      --timeout MS           ceiling on every network wait — connect, preflight
                             and each request (default 10000)
      --retries N            retries for transient failures (default 3)
  -c, --concurrency N        simultaneous requests (default 10)

Other
      --dry-run              resolve and report; download nothing
      --no-verify            skip checksum verification
  -q, --quiet                warnings and errors only
  -y, --yes                  never prompt
```

## Architecture

```
packages/core          the engine — resolution, closure walk, download,
                       verification, layout, archiving. Knows nothing about npm.
packages/registry-npm  the npm-protocol backend. Implements core's Registry
                       service; the only code that talks to a registry.
packages/cli           argument parsing, progress rendering, summaries.
apps/web               the docs site and the browser runner — `packall` compiled
                       to nothing but layers, running in a tab.
```

Registry-agnostic isn't a flag here, it's the shape of the code. `Registry` is a service with three operations — `preflight`, `packument`, `download` — and everything downstream is written against it. Supporting a registry that doesn't speak the npm protocol means implementing that interface and nothing else.

The same seam is why the test suite can exercise the entire engine — range expansion, cycles, platform filtering, integrity failures, archive layout, temp-directory cleanup — against an in-memory registry with no network and no fixtures on disk. It's also what makes the lockfile tests meaningful: the fake registry publishes versions _newer_ than the fixtures pin, so a resolver that quietly preferred them would fail the test rather than pass it unnoticed.

Lockfile support is two parts: `core/src/lockfile/` flattens npm, pnpm and bun files into one graph keyed by `name@version`, and `core/src/locked-resolve.ts` turns that graph into the same `Resolution` the range resolver produces — so layout, archiving, the manifest and the summary can't tell which path built it.

The browser runner is the same seam again, one level up. `apps/web` supplies `FileSystem`, `Path`, `Crypto`, `Archiver` and `HttpClient` implementations and then runs `@packall/cli` itself — same parser, same handler, same renderer, same summary. Nothing is reimplemented, so nothing can drift.

Built on [Effect v4](https://effect.website) (beta), TypeScript 7, tsdown, Turborepo, changesets, oxlint and Vitest.

## Development

```bash
pnpm install
pnpm build           # turbo run build
pnpm check           # tsc -p, per package
pnpm test            # vitest
pnpm lint            # oxlint
pnpm fmt             # oxfmt
pnpm changeset       # record a release note
```

`pnpm dev` serves the docs site and the browser runner together — turbo generates the API
reference first, so it is always present and always current.

To run the CLI from source, `pnpm cli` — turbo rebuilds first, so you are never running stale output:

```bash
pnpm cli --dry-run esbuild@0.21.5
```

## License

MIT
