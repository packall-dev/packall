# @packall/core

## 0.6.2

### Patch Changes

- 6239fd4: The package's repository and issue links point to github.com/packall-dev/packall.

## 0.6.1

## 0.6.0

### Minor Changes

- 0796c53: **Breaking for library consumers: packall is built on Effect 4.0.0.** `@packall/core` and
  `@packall/registry-npm` peer-depend on `effect@~4.0.0`, where they asked for exactly
  `4.0.0-beta.103`. Install `effect@4.0.0` or a later 4.0 patch alongside them, and move
  `@effect/platform-node` and any other `@effect/*` package to the same version. Effect releases
  every package under one version number.
  
  Effect 4.0.0 renames what the beta exported, so code that builds on packall's layers changes with
  it:
  
  - `effect/unstable/cli`, `effect/unstable/http` and `effect/unstable/process` are `effect/cli`,
    `effect/http` and `effect/process`. Effect still tags all three `@stability unstable`, which
    means they may break in a minor release. For that reason the peer range takes patch releases
    and stops short of 4.1.
  - The CLI constructors are capitalised: `Flag.Boolean`, `Flag.Int`, `Flag.String`, `Flag.Literals`,
    `Flag.File`, `Flag.Directory`, `Argument.String`, `Prompt.Select` and `Prompt.MultiSelect`.
  - `effect/Encoding` is split into `effect/encoding/Base64` and `effect/encoding/Hex`.
  - `FileSystem.File.Info.size` is a `ByteSize`. A `FileSystem` layer of your own builds it with
    `ByteSize.bytes`, where it called `FileSystem.Size`.
  
  The `packall` command takes the same flags and prints the same output.

## 0.5.6

### Patch Changes

- e2596f8: Point the repository and issue links at the project's new home.
  
  The project now lives at `gitlab.com/yl-packall/packall`. The `repository` and `bugs` fields
  carry that path, so the links on the npm page reach the source and the issue tracker directly.

## 0.5.5

### Patch Changes

- 3e65851: `per-spec` and `single` archives no longer write any entry as a hard link to another. The
  staging tree is built with hard links, and node-tar takes `dev:ino` as a file's identity, so on
  a platform where those numbers are not unique — Windows reports the same `ino` for different
  files — one package's path could be written as a link to a different package's file. Extracted,
  that package's tarball held the other one's bytes, in a bundle that reported success and listed
  the correct integrity for both.

## 0.5.4

### Patch Changes

- 66ab904: Resolve from a registry and resolve from a lockfile now record packages through the same code:
  adding a package, merging each further reason it was pulled in for, and ordering the result by
  name and then version. Resolutions are unchanged.
- e3fff4e: Built with tsdown 0.23, which now emits the type declarations too. Each entry point ships one
  bundled `.d.ts` with a declaration map instead of one per source file, and `package.json` gains
  a top-level `types` field. The published entry points, `bin` commands and file extensions are
  unchanged.

## 0.5.3

### Patch Changes

- 766cbc0: Reword the package description to say what the engine does: it resolves, downloads, verifies
  and packages an npm dependency closure for offline import.
- 67ca946: Add npm keywords so the package can be found by what it does: airgap, bundle, dependencies,
  effect, integrity, npm, offline and tarball.
- a784631: Tighten the documentation shipped in the type declarations.
  
  Module-level comments no longer appear at the top of the published `.d.ts` files. Several of
  them pointed at notes in the source repository that are not part of the package. What they
  explained now lives on the exported symbols: the `Archiver` tag says why packing is a service
  you provide rather than a function, the `Registry` tag states that implementing its interface
  is all a new registry backend needs, and `tarballFileName` notes that the registry file name
  drops the scope. No runtime behaviour changes.

## 0.5.2

### Patch Changes

- c932699: Point the repository and issue links at the project's new home.
  
  The project now lives at `gitlab.com/yelev/packall`. The `repository` and `bugs` fields carry
  that path, so the links on the npm page reach the source and the issue tracker directly rather
  than through a redirect that only holds while the old path stays vacant.

## 0.5.1

### Patch Changes

- e74019f: Report browser registry failures without guessing which response CORS hid.

  When `fetch` rejects without exposing an HTTP status, the browser runner now says that the
  response was unavailable and names the possible causes: the package may not exist, the
  registry may block the browser, or the network may be unavailable.

  Node keeps its detailed connection errors, and any environment that can read a 404 still
  reports `PackageNotFoundError`. The browser makes no second request to infer what happened.

## 0.5.0

### Minor Changes

- Fix `ReferenceError: process is not defined` at the first question the CLI asks in a browser.

  Effect's prompts pick between unicode and ASCII glyphs by reading `process.platform`
  themselves — no `typeof` guard, and nothing to intercept it with, since `Prompt.Environment`
  is `FileSystem | Path | Terminal` and the glyphs are not an option on the prompt. So
  `packall react --interactive` in a page resolved its spec and then died on the question it
  had done the resolving in order to ask. Only in a production bundle: a dev server leaves a
  `process` object behind, which turns the read into `undefined` rather than a throw, so the
  crash was invisible everywhere it could be debugged.

  `Tty` gains `platform` — `process.platform` on Node, `browser` in a page — and every host
  layer calls the new `announcePlatform` while it is being built. Node finds the question
  already answered and this leaves it alone; a browser gets the smallest object that answers
  that one question and nothing else.

  `currentPlatform` moves from `@packall/core` to `@packall/core/node`. It reads `process`, so
  it never belonged on an entry point that has to import cleanly in a browser — it was a
  landmine rather than a live bug, since nothing called it. Import it from `/node` instead;
  the rest of `platform.ts` is string work over what a manifest declares and stays where it is.

## 0.4.1

### Patch Changes

- 48c3765: Correct documentation that had drifted from the tool.

  `--file`'s help text named only a package.json and a spec list, though it has read
  lockfiles since they were added — and that one string is what `--help`, the options
  reference and the runner's controls all render.

  The package READMEs linked to `https://packall.localhost`, the local dev host, which is a
  dead link everywhere the published tarball is read. They point at the site now.
  `@packall/cli`'s README also still offered three layouts, and its `--layout` row now names
  `flat` too.

## 0.4.0

### Minor Changes

- 260db45: Add `--layout flat`, which writes every package tarball into one directory with nothing
  nested — for tooling that globs `*.tgz` rather than walking a registry tree.

  File names keep the scope, by the same rule as a per-spec archive: `@types-node@20.0.0.tgz`.
  The registry file name drops it, which would put `@types/node` and `node` at the same path;
  nothing reads the name on import, since `npm publish` takes a package's name and version from
  the `package.json` inside the tarball. The tarballs themselves are the registry's own,
  unmodified.

### Patch Changes

- 260db45: `--layout flat` reports one artifact per file rather than one for the output directory.

  `dir` reports its tree as a single artifact because the paths are what make it importable,
  so the tree is the unit. Flat has no paths to preserve and every file publishes on its own,
  so a run over 56 packages said "1 artifact" while writing 58 files. It now counts each
  tarball, plus `bundle-manifest.json` and `IMPORT.md` — every loose file the run produced,
  so the total matches what `ls` shows.

  Artifacts carry a new `file` kind for those two, and the summary no longer prints a package
  count for an artifact that holds none: `bundle-manifest.json  1.6 KB  (0 packages)` read as
  a fault rather than a fact.

  The browser's artifact panel leaves the two summary files out. It answers "what did that
  command make" for the purpose of downloading one, and nobody downloads a bundle to get its
  README.

## 0.3.3

### Patch Changes

- Publish releases from GitLab CI/CD through npm trusted publishing.

## 0.3.2

### Patch Changes

- ca726bd: Point the package manifests at the site, the docs and the repository.

  All three packages published without `homepage`, `repository` or `bugs`, so an
  npm page for any of them was a description and nothing to follow. They now carry
  the site at `packall.vercel.app`, the package's own API reference under
  `/docs/api/…`, the GitLab repository with the `directory` that locates the
  package inside the monorepo, and the issue tracker.

  Metadata only — no runtime, API or dependency change.

## 0.3.1

## 0.3.0

### Minor Changes

- f633a71: Honour the TLS settings in `.npmrc`, and report connection failures as the thing that
  actually failed.

  `strict-ssl`, `cafile` and `ca`/`ca[]` were parsed and then ignored, so a registry behind
  an internal CA — the usual arrangement on a corporate network — failed the handshake with
  `Cannot reach registry …: Transport error …` while `npm install` against the same host
  worked. They now reach the connection: `Transport.layerFor` takes `{ requestTimeoutMs, tls }`
  rather than a bare timeout, and the `Npmrc` service resolves `cafile` from disk so the
  transport receives plain data. Certificates are added to the system trust store rather than
  replacing it. An unreadable `cafile` is reported as a warning rather than ending the run.

  Connection failures now name their innermost cause — `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`,
  `ECONNREFUSED`, `ENOTFOUND` — instead of the wrapper's own `Transport error (GET …)`, and a
  rejected certificate gets advice about `cafile` in place of the general network/VPN/proxy
  line, which is wrong for that case.

  `RegistryUnreachableError` accepts an optional `hint`. `Transport.Service.layerFor` changes
  shape, which affects anything supplying its own transport layer.

  Documents the registry precedence order, which was previously stated incompletely and left
  out the highest entry: `npm_config_registry` in the environment outranks `--npmrc`, and both
  `npm run` and `pnpm run` export it. No behaviour change — the `--registry` and `--npmrc` help
  text now says so.

## 0.2.0

### Minor Changes

- 746c7c9: A `per-spec` archive is now named after the spec that asked for it.

  ```
  @types/react@19.2.18  →  @types-react@19.2.18.tgz
  lodash@4.17.21        →  lodash@4.17.21.tgz
  ```

  Previously `@types-react-19.2.18.tgz` and, before that, `types-react-…`. Two
  changes, and the first one was a correctness bug.

  **The scope's `@` is kept.** Flattened — which is what `npm pack` produces —
  `@something/somewhat` and `something-somewhat` were the same file name at the
  same version. Two different packages, one path: the second landed on the first,
  and the run reported two artifacts for the one file that survived. A bundle
  short a package, called complete, discovered at the far end of an air gap by
  somebody who cannot go and fetch the missing one. An unscoped npm name may not
  begin with `@`, so keeping it rules that out by construction rather than by
  remembering to check.

  **The version is joined with `@` rather than `-`.** `foo-bar-1.0.0` is ambiguous
  by eye — package `foo` at `bar-1.0.0`, or `foo-bar` at `1.0.0`? npm's own
  notation has no such problem, because a package name may not contain `@` beyond
  its scope. So the file name is the thing you would have typed to ask for it.

  **This renames every per-spec archive**, so anything downstream matching those
  file names needs updating. Entries _inside_ a bundle are untouched: they stay in
  npm registry layout, `lodash/-/lodash-4.17.21.tgz`, because that is what makes a
  bundle importable.

  Keeping the `@` rules out the collision that matters, not every collision:
  `@a/b-c` and `@a-b/c` still meet at `@a-b-c@1.0.0.tgz`. That pair is
  pathological rather than plausible, but it would be silent, so the run refuses
  before downloading anything, names both specs and the file they want, and points
  at `--layout single`. The check runs under `--force` too: that is permission to
  replace what was already in the directory, not to let one run overwrite itself.

- ac43dd3: Turn every remaining platform dependency into a service, so the same command runs in a browser.

  💥Breaking

  Nothing in the engine or the CLI reaches for `node:` or `process` any more.
  Each place that did is now a service with a Node implementation behind a `/node` entry point, and the browser supplies its own — which is the whole difference between running `packall` in a terminal and running the identical command in a page.

  **New entry points.** `@packall/core/node` exports `layerArchiver`;
  `@packall/registry-npm/node` exports `loadNpmrc`; `@packall/cli/node` exports
  `layerTty`, `layerTransport` and `layerNpmrc`. Importing the main entry of any of the
  three now pulls in `effect/*`, `semver` and `yaml` and nothing else.

  **Hashing moved to `effect/Crypto`.** The four digests it offers — SHA-1, SHA-256,
  SHA-384, SHA-512 — are exactly the four npm publishes integrity strings for, so nothing
  is given up. `digestOf`, `hexDigestOf` and `verifyIntegrity` are now `Effect`s requiring
  `Crypto`, because WebCrypto is asynchronous and `node:crypto`'s synchronous API was the
  only thing making them look otherwise. `IntegrityHash.algorithm` narrows from `string` to
  the new `IntegrityAlgorithm`. `Buffer` and `timingSafeEqual` are gone; the comparison is
  constant-time in plain JavaScript and base64/hex encoding comes from `effect/Encoding`.

  **Archiving is a service.** `Archiver` joins `Registry` and `Progress`, and
  `createArchive` requires it. This closes a real hole rather than adding indirection:
  everywhere else the engine reaches the disk through `effect/FileSystem`, but `node-tar`
  opened the paths it was given with Node's own `fs`, so the abstraction was being bypassed
  at exactly one point — invisible until something other than Node supplied the filesystem.
  `bundle`, `bundleLocked`, `bundleResolved` and `downloadAll` gain `Archiver` and `Crypto`
  in their requirements.

  **`.npmrc` discovery is a service.** Finding a machine's configuration needs a home
  directory, a working directory and an environment; the npm protocol needs none of them.
  `loadNpmrc` therefore moved to `@packall/registry-npm/node`, and the CLI gained an
  `Npmrc` service so a host can answer the question its own way. `parseNpmrc` stays on the
  main entry point and is what a browser uses on a file it was handed — but its `env`
  parameter is now **required**, because a default that quietly read `process.env` would,
  somewhere without a `process`, expand every `${NPM_TOKEN}` to nothing and build an
  `Authorization` header out of an empty string.

  **The terminal and the transport are services too.** `Tty` carries what the CLI used to
  read from `process` — whether stderr is a terminal, how wide it is, where to write, and
  the working directory paths are rendered against. `Transport` supplies the HTTP client,
  as a factory rather than a layer because the connect-phase deadline cannot be built until
  `--timeout` is parsed. It also declares `canProbeRoot`: preflight `GET`s the registry
  root, and `registry.npmjs.org/` answers without CORS headers while every path beneath it
  allows them, so a browser skips a probe that would fail for reasons unrelated to
  reachability.

  `summary.ts` and `input/lockfile.ts` moved onto the `Path` service, so `relativeToCwd`,
  `equivalentCommand` and `toText` take the host as a value, and `importerPath` and
  `lockfileCandidates` take a `Path`.

### Patch Changes

- ac43dd3: `per-spec` writes one archive per distinct root version, not one per spec.

  `react`, `react@latest` and `react@19.2.8` are three ways of asking for the same
  thing, and after resolution they are indistinguishable — but each was a root,
  and each root got an archive. Since the file is named for the resolved package
  and version, they were the same bytes under the same name, written over each
  other: `ls` showed one file while the run reported three artifacts and three
  times the size.

  It also reached further than the summary. The duplication ratio that decides
  whether to ask about the layout is `entries ÷ distinct packages`, so two specs
  for one package read as 2× duplication — the tool offering to deduplicate a
  bundle whose duplication it had invented itself.

  Deduplicated by package name and resolved version, at the roots only; the
  packages inside an archive were already deduplicated by resolution. Keyed by
  name and version rather than by the archive's file name, because a scoped name
  is flattened to make one — `@foo/bar` and `foo-bar` can spell the same file, and
  those are two different packages that should collide loudly rather than be
  merged.

- 77098bd: Each package now ships its own `README.md`.

  All three published packages previously went to npm with no readme at all, so their
  package pages showed nothing but the description line — the one place a reader looks
  before deciding whether to install. Each file is written to that package's own audience
  rather than being a copy of the repo readme: `core` opens on the `Registry` service seam
  an embedder has to implement, `registry-npm` on what it provides and what it expects from
  the network, and `cli` on the command a person actually types.

  No API changed. This is what the tarballs carry.

## 0.1.0

### Minor Changes

- Restructure the core package to the repo's codebase-structure and
  typescript-conventions standards.

  💥Breaking

  The namespace re-exports (`Bundle`, `Lockfile`, …) are gone; `index.ts` now
  exposes a curated list of named exports. `Layout.packagePath` is now
  `packagePath`, `LayoutKind` is now `Layout`, and `lockfileNames` is now
  `formatByLockfileName`, with `lockfileNamesFor(format)` for the reverse lookup.

  `RegistryService` is now `Registry.Service` and `ProgressService` is now
  `Progress.Service`. Source files are `kebab-case`, string-union constants are
  object enums, every `interface` is a `type`, and the stricter unchecked-index,
  unused-local, and unused-parameter checks are enabled.

- Rename core timeout options and rebuild input validation on Effect's `Schema`.

  💥Breaking

  `RegistryUnreachableError.timeoutMillis` is now `timeoutMs`. The package now
  exports `StringRecordSchema`, `StringArraySchema`, the optional flag-record
  variants, and `tolerant` for registry backends and other decode boundaries.
  Registry responses, package.json files, and lockfiles use the same tolerant
  Effect Schema decoding rules.

- Bundle the exact versions a lockfile pins, instead of re-resolving ranges.

  `package-lock.json` (v1–v3), `npm-shrinkwrap.json`, `pnpm-lock.yaml` (v5, v6,
  v9), and `bun.lock` are detected from content. A package.json uses the nearest
  lockfile by default, and pinning applies to the complete dependency graph.
  Missing pins and unavailable pinned versions fail explicitly; registry-ineligible
  `workspace:`, `file:`, and git entries are reported and skipped.

### Patch Changes

- Updated dependencies: none.

## 0.0.1

### Patch Changes

- Initial release of the registry-agnostic bundling engine: dependency resolution,
  closure walking, platform filtering, integrity verification, lockfile parsing,
  manifest generation, and per-spec, single, and directory output layouts.
