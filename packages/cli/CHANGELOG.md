# @packall/cli

## 0.6.1

### Patch Changes

- f108bbc: Input mistakes now print as `Input: …` instead of `Error: …`. This covers no specs, specs that don't parse, an unrecognised `--platform` value, specs combined with a lockfile, and a lockfile that can't be found, isn't one, or can't be chosen among several. Each one fails with the new exported `InputError`. A host that implements `Tty` now gets the failing error's `_tag` as `exit`'s second argument, so it can tell failures apart without reading their messages.
- @packall/core@0.6.1
  - @packall/registry-npm@0.6.1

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

### Patch Changes

- Updated dependencies [0796c53]
  - @packall/core@0.6.0
  - @packall/registry-npm@0.6.0

## 0.5.6

### Patch Changes

- e2596f8: Point the repository and issue links at the project's new home.
  
  The project now lives at `gitlab.com/yl-packall/packall`. The `repository` and `bugs` fields
  carry that path, so the links on the npm page reach the source and the issue tracker directly.
- Updated dependencies [e2596f8]
  - @packall/core@0.5.6
  - @packall/registry-npm@0.5.6

## 0.5.5

### Patch Changes

- Updated dependencies [3e65851]
  - @packall/core@0.5.5
  - @packall/registry-npm@0.5.5

## 0.5.4

### Patch Changes

- afbfc97: Fix a crash at startup after a fresh `npm install` or `npx`. `@effect/platform-node-shared` is now a
  direct dependency pinned to the same `4.0.0-beta.103` as `effect`, so npm no longer resolves it to a
  later prerelease that imports modules this `effect` version does not have.
- e3fff4e: Built with tsdown 0.23, which now emits the type declarations too. Each entry point ships one
  bundled `.d.ts` with a declaration map instead of one per source file, and `package.json` gains
  a top-level `types` field. The published entry points, `bin` commands and file extensions are
  unchanged.
- Updated dependencies [66ab904]
- Updated dependencies [e3fff4e]
  - @packall/core@0.5.4
  - @packall/registry-npm@0.5.4

## 0.5.3

### Patch Changes

- a784631: Explain the host services in their type documentation.
  
  The `Transport` tag now says why it provides a factory rather than a client: the connection
  cannot be built until `--timeout` has been parsed. `Tty.path` explains why path handling is
  part of the host service, and `ProgressRenderer.Ticker` explains why the progress line redraws
  on a timer as well as on events. Module-level comments no longer appear in the published
  `.d.ts` files. No runtime behaviour changes.
- 67ca946: Link the README to the options reference.
  
  The README now points to the page that lists every flag and its default, and names the API
  reference as the page for the programmatic API.
- Updated dependencies [766cbc0]
- Updated dependencies [766cbc0]
- Updated dependencies [67ca946]
- Updated dependencies [67ca946]
- Updated dependencies [a784631]
- Updated dependencies [a784631]
- Updated dependencies [67ca946]
  - @packall/core@0.5.3
  - @packall/registry-npm@0.5.3

## 0.5.2

### Patch Changes

- c932699: Point the repository and issue links at the project's new home.
  
  The project now lives at `gitlab.com/yelev/packall`. The `repository` and `bugs` fields carry
  that path, so the links on the npm page reach the source and the issue tracker directly rather
  than through a redirect that only holds while the old path stays vacant.
- Updated dependencies [c932699]
  - @packall/core@0.5.2
  - @packall/registry-npm@0.5.2

## 0.5.1

### Patch Changes

- e74019f: Report browser registry failures without guessing which response CORS hid.

  When `fetch` rejects without exposing an HTTP status, the browser runner now says that the
  response was unavailable and names the possible causes: the package may not exist, the
  registry may block the browser, or the network may be unavailable.

  Node keeps its detailed connection errors, and any environment that can read a 404 still
  reports `PackageNotFoundError`. The browser makes no second request to infer what happened.

- Updated dependencies [e74019f]
  - @packall/core@0.5.1
  - @packall/registry-npm@0.5.1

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

### Patch Changes

- Updated dependencies
  - @packall/core@0.5.0
  - @packall/registry-npm@0.5.0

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

- Updated dependencies [48c3765]
  - @packall/registry-npm@0.4.1
  - @packall/core@0.4.1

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

- Updated dependencies [260db45]
- Updated dependencies [260db45]
  - @packall/core@0.4.0
  - @packall/registry-npm@0.4.0

## 0.3.3

### Patch Changes

- Publish releases from GitLab CI/CD through npm trusted publishing.
- Updated dependencies
  - @packall/core@0.3.3
  - @packall/registry-npm@0.3.3

## 0.3.2

### Patch Changes

- ca726bd: Point the package manifests at the site, the docs and the repository.

  All three packages published without `homepage`, `repository` or `bugs`, so an
  npm page for any of them was a description and nothing to follow. They now carry
  the site at `packall.vercel.app`, the package's own API reference under
  `/docs/api/…`, the GitLab repository with the `directory` that locates the
  package inside the monorepo, and the issue tracker.

  Metadata only — no runtime, API or dependency change.

- Updated dependencies [ca726bd]
  - @packall/registry-npm@0.3.2
  - @packall/core@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies [87ed51b]
  - @packall/registry-npm@0.3.1
  - @packall/core@0.3.1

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

### Patch Changes

- Updated dependencies [f633a71]
  - @packall/registry-npm@0.3.0
  - @packall/core@0.3.0

## 0.2.0

### Minor Changes

- ac43dd3: Expose the command surface as data, so anything that presents the CLI reads the same declaration the parser is built from.

  `descriptors` describes every flag — name, alias, metavar, description, group, type,
  default, and the flag it depends on — and `flags.ts` builds Effect's `Flag` values from
  it. Also exported: `flagDescriptors` (the same thing as a list), `FlagGroup`,
  `specsDescriptor`, and `flags` / `specsArgument` themselves.

  The point is that a form composing a command, or a page documenting one, needs the
  surface without needing a parser. A second hand-maintained copy of thirty flag names,
  aliases and defaults is a drift bug with a delay on it — the kind discovered by somebody
  running a command that no longer exists.

  Data rather than reflection because defaults cannot be recovered any other way: a
  `Flag`'s name, aliases, description and metavar are all readable from Effect's
  `Param.Single`, but `withDefault` composes to `map(optional(self), …)` and the value ends
  up captured in a closure. Defaults are the most consequential thing on this surface, so
  they are stated.

  Because the descriptors are declared `as const`, a consumer can derive precisely-typed
  values from them — `layout` is `"per-spec" | "single" | "dir" | undefined`, not `string`.

  Accompanied by `test/surface.test.ts`, which drives the real parser over argv and asserts
  every default, alias, negation and repeatable flag. There was previously no test of the
  command surface at all, so a renamed flag or a flipped default would have passed `check`
  and `test` and been found by whoever ran the wrong command against a corporate registry.

- ac43dd3: `--layout-threshold` now switches the layout instead of asking sooner.

  💥Breaking

  Passing the flag used to move the point at which the run _asked_ about layout. It now
  answers the question instead: given a number, the run switches to `--layout single` above
  that many archives, or at 2× duplication, and says so. Omit it and the behaviour is
  unchanged — you are asked, at 20.

  That makes the flag useful where the prompt never could be. Because switching needs
  nobody to be watching, an explicit threshold is honoured under `--yes`, under `--json`,
  behind a pipe and in CI — all the places the question was previously skipped entirely,
  leaving a run to write two hundred separate tarballs without comment.

  |                        |                                                                   |
  | ---------------------- | ----------------------------------------------------------------- |
  | Omitted                | Asks at 20, when something is listening                           |
  | `--layout-threshold N` | Switches to `single` above N archives or 2× duplication, silently |
  | `--layout-threshold 0` | Neither asks nor switches                                         |

  An explicit `--layout` still outranks all of it.

  The flag is now optional rather than defaulting to `20`, since absence and the number 20
  had to mean different things. `shouldPromptForLayout` is replaced by `decideLayout`,
  which returns `Keep`, `Ask` or `Switch` — a boolean could no longer carry the answer.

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

- ac43dd3: Separate "can repaint a line" from "can read one" in the `Tty` service.

  `interactive` was derived from `process.stderr.isTTY` and then used for both the
  progress renderer and every prompt. Those are properties of different streams,
  and conflating them is a bug on any host where they differ:

  - `packall … < /dev/null` has a repaintable stderr and no stdin, and would still
    try to ask which `--layout` to use on a large bundle.
  - Before browser prompt routing, a browser terminal repainted perfectly but
    could not be read through this service because the page's line editor owned
    the keystrokes.

  `Tty` gains `canPrompt`, which the Node layer takes from `process.stdin.isTTY`.
  The renderer keeps using `isInteractive`; `collectInput`, `choosePlatforms`,
  `chooseLayout` and `resolveOverwrites` now use `canPrompt`. A host that cannot
  ask falls back to exactly what a pipe gets today — keep the layout, refuse the
  overwrite and say so — instead of failing on end-of-input.

  The layout prompt is the one that made this matter, because it is deliberately
  not gated behind `--interactive`, so an ordinary `packall -f package.json`
  reaches it.

### Patch Changes

- ac43dd3: `--help` now opens with a `DESCRIPTION` section saying what the tool is for,
  rather than going straight from the command name to `USAGE`. The sentence is the
  same one the package description and the README's opening line use.
- 77098bd: Each package now ships its own `README.md`.

  All three published packages previously went to npm with no readme at all, so their
  package pages showed nothing but the description line — the one place a reader looks
  before deciding whether to install. Each file is written to that package's own audience
  rather than being a copy of the repo readme: `core` opens on the `Registry` service seam
  an embedder has to implement, `registry-npm` on what it provides and what it expects from
  the network, and `cli` on the command a person actually types.

  No API changed. This is what the tarballs carry.

- ac43dd3: Stop the progress renderer throwing where `setInterval` returns a number.

  `ProgressRenderer` is documented as a plain state machine with its clock and timer
  injected, and it is — except that its _default_ ticker called `.unref()` on the handle
  `setInterval` returned. That is Node's, and it matters there: an animation must never be
  the reason a finished process is still running.

  Anywhere else, `setInterval` returns a number, and `.unref()` on a number throws — after
  the interval has already been registered. So the repaint timer outlived the exception
  that killed the run: a spinner turning indefinitely over a dead command, with the elapsed
  clock sailing past the deadline it was counting towards. The fix is a capability check,
  which keeps the Node behaviour exactly as it was.

- Updated dependencies [746c7c9]
- Updated dependencies [ac43dd3]
- Updated dependencies [77098bd]
- Updated dependencies [ac43dd3]
- Updated dependencies [ac43dd3]
  - @packall/core@0.2.0
  - @packall/registry-npm@0.2.0

## 0.1.0

### Minor Changes

- Restructure the CLI to the repo's codebase-structure and
  typescript-conventions standards.

  💥Breaking

  The namespace re-exports (`Npmrc`, …) are gone; `index.ts` now exposes a
  curated list of named exports. `Progress.emit` and `Progress.layerSilent` are
  now `emitProgress` and `layerSilentProgress`, and `NpmrcLoader.load` is now
  `loadNpmrc`. `RendererOptions` and `Ticker` are now
  `ProgressRenderer.Options` and `ProgressRenderer.Ticker`.

- Rename CLI timing options to `…Ms` and rebuild retry and input validation on
  Effect's `Schedule` and `Schema`.

  💥Breaking

  `ProgressRenderer.Options.frameIntervalMillis`, `tickIntervalMillis`, and
  `preflightTimeoutMillis` are now `frameIntervalMs`, `tickIntervalMs`, and
  `preflightTimeoutMs`. `format.duration` omits empty trailing units, so whole
  minutes and hours render as `1m` and `1h`.

### Patch Changes

- Updated dependencies:
  - @packall/core@0.1.0
  - @packall/registry-npm@0.1.0

## 0.0.1

### Patch Changes

- Initial release of the `packall`/`npmb` command. It bundles multiple package
  specs and their dependency closures, supports package.json, lockfile, and
  spec-list input, reports live progress, verifies integrity, and writes
  per-spec, single, or directory outputs with interactive and CI-friendly modes.
