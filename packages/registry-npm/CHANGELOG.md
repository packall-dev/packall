# @packall/registry-npm

## 0.6.2

### Patch Changes

- 6239fd4: The package's repository and issue links point to github.com/packall-dev/packall.
- Updated dependencies [6239fd4]
  - @packall/core@0.6.2

## 0.6.1

### Patch Changes

- @packall/core@0.6.1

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

## 0.5.6

### Patch Changes

- e2596f8: Point the repository and issue links at the project's new home.
  
  The project now lives at `gitlab.com/yl-packall/packall`. The `repository` and `bugs` fields
  carry that path, so the links on the npm page reach the source and the issue tracker directly.
- Updated dependencies [e2596f8]
  - @packall/core@0.5.6

## 0.5.5

### Patch Changes

- Updated dependencies [3e65851]
  - @packall/core@0.5.5

## 0.5.4

### Patch Changes

- e3fff4e: Built with tsdown 0.23, which now emits the type declarations too. Each entry point ships one
  bundled `.d.ts` with a declaration map instead of one per source file, and `package.json` gains
  a top-level `types` field. The published entry points, `bin` commands and file extensions are
  unchanged.
- Updated dependencies [66ab904]
- Updated dependencies [e3fff4e]
  - @packall/core@0.5.4

## 0.5.3

### Patch Changes

- 766cbc0: Reword the package description to say what the backend provides alongside the protocol:
  `.npmrc` parsing, credentials and retries.
- 67ca946: Add npm keywords naming the protocol, the configuration and the registries the backend works
  with: artifactory, effect, github-packages, gitlab, nexus, npm, npmrc, pnpm, registry and
  verdaccio.
- a784631: Document `parsePackument` and tighten `loadNpmrc`'s documentation.
  
  `parsePackument` had no documentation. It now says that it returns `null` only when the
  envelope itself is unreadable, that each version is decoded separately so one unusable entry
  costs only itself, and that a manifest missing its name or version takes them from the
  envelope. `loadNpmrc` still documents the full precedence order and is shorter. Module-level
  comments no longer appear in the published `.d.ts` files. No runtime behaviour changes.
- 67ca946: Use a straight apostrophe in the README.
- Updated dependencies [766cbc0]
- Updated dependencies [67ca946]
- Updated dependencies [a784631]
  - @packall/core@0.5.3

## 0.5.2

### Patch Changes

- c932699: Point the repository and issue links at the project's new home.
  
  The project now lives at `gitlab.com/yelev/packall`. The `repository` and `bugs` fields carry
  that path, so the links on the npm page reach the source and the issue tracker directly rather
  than through a redirect that only holds while the old path stays vacant.
- Updated dependencies [c932699]
  - @packall/core@0.5.2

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

## 0.5.0

### Patch Changes

- Updated dependencies
  - @packall/core@0.5.0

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
  - @packall/core@0.4.1

## 0.4.0

### Patch Changes

- Updated dependencies [260db45]
- Updated dependencies [260db45]
  - @packall/core@0.4.0

## 0.3.3

### Patch Changes

- Publish releases from GitLab CI/CD through npm trusted publishing.
- Updated dependencies
  - @packall/core@0.3.3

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
  - @packall/core@0.3.2

## 0.3.1

### Patch Changes

- 87ed51b: Follow HTTP redirects, so GitLab and GitHub Packages work.

  Both serve tarballs held in object storage as a 302, and neither Effect's `HttpClient` nor
  undici follows one unless asked — so a package hosted on either failed with
  `Unexpected response … HTTP 302`. The public npm registry serves tarballs directly, which is
  why it was unaffected.

  The credential is dropped when a redirect crosses origins, and kept when it stays on the same
  host. That is not incidental: forwarding it would send a registry token to a third party, and
  a pre-signed storage URL rejects a request carrying a second authentication mechanism.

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
  - @packall/core@0.3.0

## 0.2.0

### Minor Changes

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

- ac43dd3: Carry registry credentials as `Redacted`, and stop building auth headers out of malformed base64.

  💥Breaking

  `Credentials` now holds `Redacted<string>` rather than `string`, and
  `authorizationHeader` returns `Redacted<string> | undefined`. There is exactly one place
  a credential becomes a plain string — the moment it is set as a header — and from there
  Effect's own `Headers` redaction covers it, since `authorization` is in its default
  redacted-name list. An accidental `console.log`, a serialized error, or a crash
  reporter's breadcrumb prints `<redacted>` instead of somebody's registry token.

  `_password` decoding moved from `Buffer` to `effect/Encoding`, which also fixes a quiet
  failure: a `_password` that is not valid base64 used to decode to mojibake and produce an
  `Authorization` header built from garbage, which a registry rejects with a 401 that
  points nowhere near the actual problem. Such a key is now skipped, so a broader
  credential further along the path can still match.

### Patch Changes

- 77098bd: Each package now ships its own `README.md`.

  All three published packages previously went to npm with no readme at all, so their
  package pages showed nothing but the description line — the one place a reader looks
  before deciding whether to install. Each file is written to that package's own audience
  rather than being a copy of the repo readme: `core` opens on the `Registry` service seam
  an embedder has to implement, `registry-npm` on what it provides and what it expects from
  the network, and `cli` on the command a person actually types.

  No API changed. This is what the tarballs carry.

- Updated dependencies [746c7c9]
- Updated dependencies [ac43dd3]
- Updated dependencies [77098bd]
- Updated dependencies [ac43dd3]
  - @packall/core@0.2.0

## 0.1.0

### Minor Changes

- Restructure the npm registry backend to the repo's codebase-structure and
  typescript-conventions standards.

  💥Breaking

  The namespace re-exports (`Npmrc`, …) are gone; `index.ts` now exposes a
  curated list of named exports. `NpmrcLoader.load` is now `loadNpmrc`, and the
  Node-only loader lives behind `@packall/registry-npm/node`.

- Rename registry timing options to `…Ms` and rebuild retry and input
  validation on Effect's `Schedule` and `Schema`.

  💥Breaking

  `NpmRegistryOptions.requestTimeoutMillis` and `preflightTimeoutMillis` are now
  `requestTimeoutMs` and `preflightTimeoutMs`; `RetryPolicy.baseDelayMillis` and
  `maxDelayMillis` are now `baseDelayMs` and `maxDelayMs`. `delayFor` is gone;
  `scheduleFor(policy)` returns the composable backoff schedule instead.

  Retry behavior is unchanged: capped exponential backoff with full jitter is
  used only for transient network failures, HTTP 5xx, and HTTP 429. Missing
  packages, authentication failures, and integrity mismatches are not retried.
  Registry responses and npm configuration use the shared tolerant Effect
  Schema decoding rules.

### Patch Changes

- Updated dependencies: `@packall/core@0.1.0`.

## 0.0.1

### Patch Changes

- Initial release of the npm-protocol registry backend for npmjs, Artifactory,
  Nexus, Verdaccio, and GitHub Packages, including `.npmrc` discovery, scoped
  registries, credentials, bounded requests, preflight checks, and transient-only
  retries.
