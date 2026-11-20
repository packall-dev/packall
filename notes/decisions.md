# Decisions

What was settled, and what the alternative was. A decision is here because the code alone
does not explain it: the shape that got built is visible, the three that did not are not.

For what the tool must do, see [requirements.md](requirements.md). For the bugs that cost a
day to find, see [traps.md](traps.md). For how the documentation is organised, see
[documentation.md](documentation.md).

## The table

Several of these were revised while building, and the revision is the interesting half —
it is recorded as _"X, revised from Y"_ rather than as X alone.

| #   | Decision                      | Outcome                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Docs framework                | **Fumadocs on TanStack Start** — one app, docs and runner together                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2   | Browser execution             | **Full** — real resolution, download, verification and archives, client-side; artifacts are downloadable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 3   | Flag metadata                 | **Declarative descriptors in `@packall/cli-core`**, revised from `core` — which has no business knowing about `--no-optional`. The CLI builds Effect `Flag`s from them; the web app builds controls and the reference page renders from the same data                                                                                                                                                                                                                                                                                                                                                                                |
| 4   | Interactive prompts           | **Carried, in the terminal**, revised twice from "not supported". `Prompt.Environment` is `FileSystem \| Path \| Terminal` — no `process`, no raw mode — so the gap was routing rather than capability: a prompt takes the keyboard from the line editor for its duration, as a foreground process does                                                                                                                                                                                                                                                                                                                              |
| 5   | Browser-only code             | **Lives in the web app, and is _only layers_.** The web app runs `@packall/cli` itself rather than reassembling the engine                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 6   | Hashing                       | **Effect's `Digest`**, revised from a `Hasher` service of our own — Effect already ships that service. See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 7   | Multi-artifact downloads      | **A `download [--zip <name>] <path>…` command, plus a panel that runs it.** The shell has files, so getting one out is a command like any other, and the panel runs that same command rather than saving files a second way. Revised twice from "no zip": first for bulk downloads, then to let a _folder_ be an argument to `--zip` — a browser saves files, so a folder can only leave as an archive, and `--zip` is where the name for one already comes from. Bare `download bundles/` still refuses, because without `--zip` there is no archive to put anything in. Still no folder picker — `--out` already makes directories |
| 8   | `--registry` / `--npmrc`      | **Composable, and attempted.** An uploaded `.npmrc` is parsed client-side so private registries can be reached where they permit it. No credential _fields_ — the file is the only input                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 9   | Runner route                  | `/run`, with query-parameter share links through TanStack Router's own typed search params. Only `--registry` and `--registry-fallback` are withheld; the three file flags travel with a caveat, and `--out` travels plainly                                                                                                                                                                                                                                                                                                                                                                                                         |
| 10  | API reference                 | **`fumadocs-typescript` for type tables in authored prose.** `@effect/docgen` was evaluated and not adopted — see below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 11  | Terminal UI                   | **`wterm` driven by the CLI's own `ProgressRenderer`**, with a file tree of the artifacts beside it — `@pierre/trees`, revised from a flat list. A run writes a shape, and a list rendered it as repeated path prefixes down a twenty-rem column. shadcn/ui for everything else                                                                                                                                                                                                                                                                                                                                                      |
| 12  | `just-bash`                   | **Yes, and it is the runner**, revised from "no". It supplies the shell and the filesystem `packall` reads and writes. Its own `BashShell` is _not_ used — see [traps.md](traps.md). Roughly 1.2 MB, in a chunk only `/run` loads and only once a session boots                                                                                                                                                                                                                                                                                                                                                                      |
| 13  | TanStack Markdown / Highlight | No / defer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 14  | Client state                  | **TanStack Store**, arrived at transitively. See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 15  | `--layout-threshold`          | **Passing it switches; omitting it asks.** Given a number, the run moves to `--layout single` at that many archives (or 2× duplication) without a prompt, and works under `--yes`, `--json` and pipes. Omitted, it asks at 20. `0` does neither                                                                                                                                                                                                                                                                                                                                                                                      |
| 16  | Form library                  | **TanStack Form v1** — it infers from `defaultValues`, which is derived from the descriptors by a mapped type. Formisch infers from a Valibot schema we would have to maintain in parallel                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 17  | Theme                         | **Both, and the terminal is in both.** One set of roles, two sets of values, resolved at use through `@theme inline`. Not an inversion: the accent's chroma moves with its lightness, because one green cannot carry on both papers. The terminal gets a recessed screen so it is not the page with a border                                                                                                                                                                                                                                                                                                                         |
| 18  | Shell confinement             | **None, and none is needed.** The filesystem is a `Map` in the tab; there is no host, no network from the shell, no `js-exec`, no subprocesses. Confining to `/home/user` would break `--out /tmp/x` and the staging root in exchange for nothing the browser was not already enforcing                                                                                                                                                                                                                                                                                                                                              |
| 19  | Bash command table            | **An allow-list, not the default eighty.** Out: what cannot work in a browser (`gzip`, `gunzip`, `zcat`, all on `node:zlib`), what nests a shell in a shell (`bash`, `sh`), and what blocks the single queue that draws the prompt (`sleep`, `timeout`). **`tar` is in, as a command of ours** — `just-bash`'s own refuses to run in a browser, which left the page unable to open the one format it produces. Nothing was missing but a command: Effect's `Tar` already packs every bundle on the way out, and gzip is `CompressionStream` rather than `node:zlib`                                                                  |
| 20  | `per-spec` archive names      | **The spec, minus the one character a file name cannot hold.** `@types/react@19.2.18` → `@types-react@19.2.18.tgz`. See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 21  | `flat` layout file names      | **The same rule, not the registry's.** A flat directory has only the file name to tell two packages apart, and the registry name drops the scope. Nothing reads the name on import, so keeping it is free. See below                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 22  | Renaming artifacts            | **In the tree, through `mv`.** A row edits its own name and the panel issues the command the prompt beside it would have taken, so there is one implementation and it is the shell's. The list then follows the **file** rather than the path: the in-memory filesystem hands out a stable token per file, `mv` preserves it across a rename of the file _or of a directory above it_, and reconciliation looks it up. Keyed on paths instead, tidying up would have read as a deletion — and `mv bundle.tgz offline.tgz` typed at the prompt would have silently emptied the panel                                                  |

## The `Archiver` service

The archive step was the one place in `core` that bypassed the `FileSystem` service, and
that is why it needed a seam rather than a shim.

Everywhere else in `core`, I/O goes through `effect/FileSystem` — which is precisely why an
in-memory filesystem carries the rest of the pipeline. `createArchive` did not: it handed a
`cwd` and a list of entry paths to node-tar's `create()`, and node-tar opened those paths
with node's own `fs`. So the staging tree could live happily in an in-memory `FileSystem`
and the archiver would still go looking for it on a real disk.

That was the actual problem — the abstraction had a hole at exactly this point, and the hole
was invisible until something other than Node provided the filesystem. The static
`import { create } from "tar"` was the lesser issue, though it also meant a browser bundle
pulled node-tar into its module graph whether or not it was called.

`Archiver` is tagged like `Registry` and `Progress` and carries the original signature
unchanged. **One tar writer for both layers, revised from node-tar on Node and `modern-tar`
in a page,** so that Node reads the staging tree through `FileSystem` too and closes the hole
above there as well. `streamTar` walks the entries through the injected `FileSystem` and
encodes them with Effect's `Tar.encode`, whose defaults (mode 0644 or 0755, uid and gid 0, an
mtime at the epoch) make the tar byte-identical for identical input. The layers differ only in
gzip: zlib at `gzipLevel` on Node, with the header's OS byte set to "unknown" so the archive
does not depend on the system that packed it, and `CompressionStream` in a page, which takes
no level. The `ArchiveStarted` /
`ArchiveCompleted` progress events are emitted by `createArchive`, outside both
implementations, so a new backend reports identically without having to remember to.

| Alternative                                                            | Why not                                                                                                                                                                                  |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content-based signature — pass entry _bytes_, never touch a filesystem | Purer, and it closes the hole properly. But Node would then buffer every tarball in memory instead of streaming from disk, which is a real regression on large bundles                   |
| Alias `tar` to a browser shim in Vite                                  | The shim has to reimplement tar regardless, so the work is identical — but it lives in build configuration rather than in code, is untestable, and is invisible to anyone reading `core` |
| A browser-specific emit path in the web app                            | Duplicates the layout logic — per-spec, single, dir — which is the one duplication this project does not permit                                                                          |
| Do nothing                                                             | The runner resolves but produces nothing downloadable, which contradicts decision 2                                                                                                      |
| Hand-write the USTAR encoder                                           | Scoped package paths routinely exceed tar's 100-byte name field, so correctness rests on prefix-splitting and PAX headers. `Tar.encode` does both                                        |

PAX support is a hard requirement because of the >100-byte name field. The scoped-package
tests in `packages/core/test/bundle.test.ts` and `archiver.test.ts` run against it for the
reason recorded in [traps.md](traps.md).

## Hashing: Effect's `Digest` rather than a service of our own

Decision 6 was withdrawn because Effect already ships the service it proposed to invent. It
was `effect/Crypto` until Effect 4.1 replaced that module with `effect/crypto/Digest`.
`integrity.ts` supports SHA-1, SHA-256, SHA-384 and SHA-512, which are `Digest`'s algorithms
other than MD5, and exactly what WebCrypto implements.

Each host provides it beside its other platform services: `node/main.ts` adds
`NodeCrypto.layerDigest`, which `NodeServices.layer` does not include, and the browser runner
provides `Digest.layerWebCrypto`, which reads `globalThis.crypto.subtle`.

The cost is the ripple: `digest` returns an `Effect`, so `digestOf` and `hexDigestOf` are
effectful and `verify` carries `Digest` in its requirements, which reaches `download.ts`.
That is the shape of a built-in rather than of an abstraction we invented, which is the
whole argument. `digest` has no error channel, so neither do they. Without `crypto.subtle`,
WebCrypto's layer still builds and a digest dies when it runs, so a run starts and then fails.
`digestOf` encodes the bytes with `effect/encoding/Base64`, and `hexDigestOf` takes hex from
`digestHex`.

**SRI parsing stays local rather than taking `ssri`.** The subset npm actually emits is
`algorithm-base64`, space-separated, and reading it is a `split` and a table lookup. The
supported-algorithm list is four keys, so a token naming anything else is simply dropped.
`ssri` would be a dependency for a regex.

## The flag surface is data, not reflection

Decision 3 settled that the flags are declared as descriptors. What it did not record is why
they are not _derived_ from the `Flag` values themselves, which would be one declaration
instead of two files.

A `Flag`'s name, aliases, description and metavar are all publicly readable from Effect's
`Param.Single`. Its **default is not**: `withDefault` composes to `map(optional(self), …)`
and the value ends up captured in a closure. Recovering it would mean depending on that
composition staying exactly as it is across Effect releases.

Defaults are the most consequential thing on this surface — they are what decides whether an
unflagged run produces an installable bundle — so they are stated rather than inferred. The
cost is that `flags.ts` must build from `descriptors.ts` and cannot check that it did;
`packages/cli/test/surface.test.ts` closes that by asserting the built surface through the
real parser.

## `summary.ts` and the `Tty` service

`summary.ts` statically imported `isAbsolute`, `relative`, `resolve` and `sep` from
`node:path`. The `Path` service carries all four, so the import could go — but the cost was
never in `summary.ts`. `relativeToCwd` is called from twenty-odd sites, nearly all of them
inside _pure string builders_ that assemble error text in `input/lockfile.ts` and
`input/specs.ts`. Making it require `Path` as an `Effect` would have dragged all of those
into `Effect`, which is wrong: they format messages.

|       | Approach                                               | Cost                                                                                                                                    |
| ----- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| A     | Add a `path` parameter to `relativeToCwd`              | Every one of the ~20 callers gains an argument, and each has to obtain the service                                                      |
| **B** | **Pass `Tty`, which already carries `path` and `cwd`** | The same ~20 edits, but each caller threads _one_ value it mostly already has — and `process.cwd()` disappears in the same change       |
| C     | Leave `node:path` alone                                | No work, and `summary.ts` stays Node-only — which matters a great deal once the browser runs the CLI rather than importing pieces of it |

**B.** With the browser running the whole CLI, `summary.ts` is not an optional nicety:
`toText` and `toJson` produce the run's output, so if they cannot run in a browser, neither
can the runner. `cli.test.ts` asserts on `relativeToCwd`, `toText`, `toJson` and
`equivalentCommand` directly, which is what made the edit mechanical.

`Tty` itself exists because `Stdio` has `args`, `stdout`, `stderr` and `stdin` but no
`isTTY` and no `columns` — the two values that decide whether the renderer draws a live line
and how wide. Its `stdout`/`stderr` are also `Sink`s, a heavy interface for a renderer that
repaints one line ten times a second. One service absorbs all twelve `process.*` sites:
Node's layer reads `process`, the browser's writes to the terminal, reports the real column
count, and treats `exit` as a failed run.

`toText` and `toJson` stay in `@packall/cli-core`. The earlier worry — that the web app importing
the CLI drags in `effect/cli` — dissolves once the browser is _running_ the CLI:
pulling in the argument parser is the point, not a cost.

**This is safe on Windows because of which `Path` layer the CLI provides.** `effect/Path`'s
own exported `layer` is posix-only, and swapping to that would quietly break `C:\…` handling.
`NodeServices.layer` provides `NodePath.layer`, which delegates to the platform's `node:path`
and is therefore win32-aware; `NodePath` also exports `layerPosix` and `layerWin32` if either
is ever wanted explicitly. In the browser, posix is correct anyway — the paths are virtual.

## `.npmrc` discovery is a host property; the npm protocol is not

The same split, applied one layer down. `run.ts` calls the `.npmrc` loader unconditionally,
so with the browser running the real CLI that line executes in a browser, where `process`
does not exist. Four Node dependencies were involved rather than the one originally
expected — `homedir`, `process.env` and `process.cwd()` in `load.ts`, and `parse.ts`
defaulting its `env` parameter to `process.env`.

- `loadNpmrc` moved behind **`@packall/npm/node`**, keeping the `homedir` and
  `process` defaults, which are correct there.
- The CLI gained an **`Npmrc` service**. Node's layer runs npm's search; the browser's parses
  the file it was handed. A browser genuinely cannot discover an `.npmrc`, so a layer saying
  "there is nothing to find, here is your file" is truer than one faking an empty environment.
- `parseNpmrc`'s `env` is now **required**. A default reads as harmless and then silently
  expands every `${NPM_TOKEN}` to nothing — an `Authorization` header built from an empty
  string, and a 401 explaining none of it.

Effect has no home-directory concept anywhere: `FileSystem` does not model one and `Path` is
pure path manipulation, so this was ours to own either way.

## TLS trust reaches the dispatcher, and the host resolves it

`.npmrc` was parsed into a flat map from the beginning, but only three kinds of key were
ever _consumed_: `registry`, `<scope>:registry`, and the credential keys. `strict-ssl`,
`cafile` and `ca` were read into the map and then ignored — so a registry behind an internal
CA failed a handshake that `npm install` completed, and said `Transport error`.

The reason it was ignored rather than merely unimplemented is structural: TLS is a property
of the **dispatcher**, not of a request. undici decides what to trust when the agent is
constructed, and `Transport.layerFor` took a single number. Nothing that knew about the
`.npmrc` could reach the thing that opened the socket.

- `layerFor` now takes **`Transport.Options`** — `requestTimeoutMs` and `tls` — for the one
  reason both members share: neither can be applied by a caller holding a client.
- The CAs are **resolved by the `Npmrc` service**, not by the transport. `cafile` is a path,
  reading it is filesystem work, and which files exist is exactly what separates a
  workstation from a tab. The transport receives plain data and stays a pure function of its
  options, with no `FileSystem` in its requirements.
- The browser's layer ignores both members and says so. `fetch` exposes neither knob, and a
  page reporting `strict-ssl` as honoured would be claiming something about a connection it
  does not make.

The alternative — a `--ca` / `--insecure` pair of flags — was not taken. The configuration
already exists on these machines, in the file npm reads; a flag would be a second place to
say it and a second thing to get wrong. An unreadable `cafile` **warns rather than fails**,
because the system store may complete the run anyway, and the failure it otherwise produces
names a certificate rather than the path that was mistyped.

Client certificates (`certfile`/`keyfile`) are deliberately out. That is mutual TLS, a
different feature with a different failure, and nothing has asked.

## `per-spec` archive names keep the scope

`@types/react@19.2.18` becomes `@types-react@19.2.18.tgz`. The scope's `@` **stays**, which
makes a scoped-against-unscoped collision impossible by construction rather than merely
checked — an unscoped npm name may not begin with one. The version joins with `@` because
`foo-bar-1.0.0` is ambiguous by eye.

This is a deliberate divergence from `npm pack`, which flattens and therefore has the
collision. It does not rule out _every_ collision, and the residue is handled by refusing
rather than by naming — see [traps.md](traps.md).

## `flat` layout does not reuse the registry file name

`flat` writes every tarball into one directory for tooling that globs `*.tgz`. The obvious
name for each file is the one the registry serves it under — the last segment of
`dist.tarball` — and that is the one name it must not use: it drops the scope, so
`@types/node` and `node` are both `node-20.0.0.tgz` and one lands on the other.

So flat files are named by the per-spec rule instead: `@types-node@20.0.0.tgz`. This costs
nothing, because a tarball's name is not read on the way back in — `npm publish` takes the
name and version from the `package.json` inside it. What is _inside_ each file is the
registry's own tarball, unmodified, which is the part that has to match.

## The landing page

`/` is built to the `landing-page-design` skill: the full above-the-fold set with one call to
action, problem and solution side by side, outcome-led benefits, the tagline reveal, proof
beside the claim it supports, a question list, risk reversal, and a closing action identical
to the first — same words, same destination, because a second action is a second decision.
That composition was chosen over a problem-first narrative opening on a proof strip and a
staged workflow; both were built and compared side by side.

**The copy is short on purpose.** A card is a bold line and a sentence, a step is a command
and a sentence, and a section heading carries the fact rather than introducing it. The
detail is in `/docs`.

Four places it departs from the skill, each taken rather than missed:

| The skill asks for                   | What the page does instead                                                                                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Geist and Phosphor                   | Keeps the site's monospace and lucide. The monospace is the site's identity and the brand mark is drawn at lucide's stroke weight                          |
| A fixed pair of greys for the hero   | A gradient from `--terminal-ink` to `--terminal-dim`, which means the same thing and inverts with the theme. The nav overlay is `terminal-surface` at 80 % |
| Social proof, without invented names | No testimonials. The proof is recorded output from real runs — see [requirements.md](requirements.md) § FR-W12                                             |
| Privacy and terms links              | `/privacy`, and the licence in place of terms. The privacy page lists every event the site counts and what never leaves the tab                            |

## Client state: settled by not needing one

The choice was constrained to **Effect Atom** or **TanStack Store**, and TanStack Form v1 is
built on `@tanstack/react-store`, so that arrived transitively and nothing has yet wanted a
store of its own.

The reasoning that pointed at Effect Atom — that the runner's state _is_ a running Effect —
turned out not to bite. The fiber lives inside `CommandTerminal` for the duration of one run,
and what the rest of the page holds is a values record and an argv array. If interruption,
concurrent runs or run history arrive, revisit it then.

## `@effect/docgen` was evaluated and not adopted

This revises the second half of decision 10. It requires `@since` on every public export and
there are none; it peer-depends on `typescript@^5` and this repo is on 7; and its markdown is
the Effect website's layout. What it is genuinely better at — type-checking `@example` blocks
— has nothing to check yet, since the repo has exactly one `@example`.

The sequence, if it is ever wanted: `@since` across the public API first, then examples, then
docgen in CI. That is a change to `packages/*` rather than to the site.

## Two smaller ones worth stating

**Errors are plain classes with a literal `_tag`, not `Data.TaggedError`.** They work with
`catchTag`/`catchTags` identically and depend on no Effect helper. That was settled while
Effect v4 was a beta and the helper could still move; it stands because nothing is gained by
changing the public error surface now.

**Timeouts race against `Effect.sleep` rather than using `Effect.timeout`,** whose failure
representation has varied between versions. The race keeps the error channel exactly ours, so
a timeout surfaces as `RegistryUnreachableError` naming the host. It must be `raceFirst` —
see [traps.md](traps.md) for what plain `race` did.

Retry was a third of these and is no longer. It was hand-written on the theory that
`Schedule` had been overhauled in v4 and that the "retry this / give up now" distinction
needed hand control. Only the first half was true, and it was a reason to _verify_ the API
rather than to avoid it: `Effect.retry` takes a `while` predicate for exactly that
distinction, so `packages/npm/src/retry.ts` is `Effect.retry` over a `Schedule`.
Interruption, the `Random` service and the retry metadata the CLI reports now come from
Effect rather than being re-implemented.

## `exactOptionalPropertyTypes` is left to each package

It is not a repository default. Every optional field is already written `?: T | undefined`,
so the distinction it draws would cost churn without buying anything.

## Timing tests: virtual time for backoff, signals for readiness

This applies to `next` at `d835c52`: Effect `4.1.2`, `@effect/vitest` `4.1.2` and Vitest 5.
One retry test is converted; the rest is proposed. No production timing code changes.

A wait in a test means one of three things, and each has its own tool:

- **Elapsed time** that the code under test measures with Effect's `Clock`: backoff and
  deadlines. `TestClock.adjust` advances it. `it.effect` provides a fresh `TestClock` per test.
- **Readiness**: a guess that work has reached some point. A `Deferred` that the work
  completes when it gets there replaces the guess.
- **Host timers** that Effect's clock does not drive: Undici's connect timer, `setInterval`,
  `setTimeout`, `Date.now`, sockets and browser timers. These stay live or get an injected
  time source.

### Which waits to change

| Location                                                                                     | What the wait means                                                    | Treatment                                                                                                                                                          |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm/test/retry.test.ts`, "retries until it succeeds" and "gives up after maxRetries"        | Elapsed backoff, shrunk to a jittered 1–2 ms policy                    | `it.effect`, pinned `Random`, a realistic policy, a forked operation and `TestClock.adjust` across each delay. A `Deferred` in `onRetry` marks entry into backoff. |
| The four `scheduleFor` tests and `delaysOf`                                                  | Schedule decisions, with no sleeping                                   | Keep. `Schedule.toStep` already checks doubling, cap, jitter and exhaustion without time passing.                                                                  |
| `core/test/bundle.test.ts`, interrupted mid-download, `setTimeout(100)`                      | Readiness: guessing that staging exists and a download is running      | Await a download-started `Deferred` before inspecting staging and interrupting.                                                                                    |
| `core/test/fake-registry.ts`, `downloadDelayMs: 2_000`                                       | Holding a download open until the interrupt, not a two-second transfer | Replace with an optional gate effect that `download` runs after recording the call. That test is its only user.                                                    |
| `npm/src/timeouts.ts`, `withTimeout`                                                         | Elapsed time before the response head                                  | New `TestClock` race tests. `registry.test.ts` covers only the connect and preflight value calculations.                                                           |
| `npm/test/registries.test.ts`, "stops on a timeout under a fallback", `requestTimeoutMs: 50` | Elapsed time: a live 50 ms ceiling on an answer that is `Effect.never` | Run the `against` helper under `it.effect`, fork it, and advance `TestClock` to the ceiling. The 401 and 405 rows of the same `it.each` need no clock.             |
| `pypi/src/registry.ts`, `retry` schedule and `timeoutOrElse`                                 | Elapsed backoff (400 ms doubling) and the request ceiling              | New `TestClock` tests. Every existing test builds the backend with `retries: 0` and none reaches the ceiling, so neither path has coverage.                        |
| `cli-core/test/renderer.test.ts`, injected `now`, `advance` and `tick`                       | Controlled elapsed time and animation frames                           | Keep. The harness already avoids timers, and `TestClock` cannot drive the default `setInterval`.                                                                   |
| `apps/web/test/archiver.test.ts`, `setTimeout(50)` after the interrupt                       | Absence: giving a reader that outlived the interrupt time to open `b`  | Keep live. No signal can prove that something did not happen; the pause bounds how long the test looks.                                                            |
| CLI and web tests that assert a timeout flag or an interrupted outcome                       | Values and classification, with no waits                               | Keep.                                                                                                                                                              |

For the cancellation test, pass the fake registry a gate such as
`Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)))`, with
`release` never completed. The test becomes `it.live`, so the Node filesystem layers keep
the live clock; it forks the bundle with `Effect.forkChild`, awaits `started`, checks that
staging exists, then awaits `Fiber.interrupt` and checks that staging is gone. The fork
belongs to the test, so a failed assertion interrupts it too. Neither advancing time nor
yielding to the scheduler proves that asynchronous filesystem work has reached the download.

### Representative conversion

`npm/test/retry.test.ts`, "reports each retry so a pause never looks like a hang", now runs
under `it.effect` with two `Deferred` signals. It pins full jitter to 1 and uses a 100 ms
base delay with a 200 ms cap. Before each sleep it checks the error, attempt and reported
delay; it checks that the call count holds at 99 ms and advances the last millisecond, then
repeats at 199 + 1 ms and joins the successful third attempt. That is 300 ms of virtual time.
The earlier test checked only the final attempt list, under live 1–2 ms delays.

`onRetry` runs before the sleep is registered, so the test must await the signal before it
advances. `TestClock.adjust` yields to fibers already sleeping, but it does not wait for I/O.
Vitest's own timeout stays the watchdog for a missing signal or a missing advance; advancing
1 ms short makes the join hang until that timeout fires, which confirms the clock is virtual.

`@effect/vitest` became a dev dependency of `@packall/npm`, the third package to use it after
`@packall/core` and `@packall/pypi`. Nothing a consumer installs changes.

### Scope and order

1. Convert the other two sleeping retry tests, keeping their success and last-error
   assertions. Add one test that interrupts during backoff: await entry into backoff,
   interrupt, advance past the remaining delay, and assert that no attempt or notification
   follows.
2. Add `npm/test/timeouts.test.ts` with four cases: success before the deadline, failure
   before the deadline, a pending request at the deadline minus 1 ms and then at it, and
   interruption while pending. `Deferred`s settle the request; an `ensuring` finalizer proves
   the loser was interrupted. After early completion or cancellation, advance past the
   deadline and check that the timeout callback never ran. The early-failure case joins
   without advancing, which catches a change from `raceFirst` to `race`.
3. Add two `pypi/test/registry.test.ts` cases with `retries: 2`: a 503 that recovers on the
   third request after 400 + 800 ms of virtual time, and a request that never answers and
   fails with `RegistryUnreachableError` at `requestTimeoutMs`. The fake `HttpClient` already
   takes a function, so a `Deferred` can hold a response open.
4. Convert the fallback timeout case in `npm/test/registries.test.ts`. The answer never
   settles, so advancing to `requestTimeoutMs` needs no signal, but the advance must wait
   until the request has reached the client; await a `Deferred` that the fake client
   completes when asked.
5. Convert the bundle cancellation test and replace `downloadDelayMs` with the gate. Do not
   put a virtual clock under the bundle suite or its Node layers.

That is four existing tests converted, one fake-registry option replaced, and eight new tests
across `npm`, `pypi` and `core`: six files including the demonstration. Leave pure tests and
unrelated `runPromise` calls alone. Estimated effort is about one engineering day with review
and full verification. Live transport coverage is separate work.

### Setup and runtime estimates

`it.effect` removes the `Effect.runPromise` wrapper and the explicit `TestClock.layer()`;
those were four lines in the demonstration. The test still grew from 16 to 47 lines, because
it now has two signals and four boundary checks. Expect the other retry conversions to grow
the same way, the cancellation test to stay about the same size, and no shared helper until
the same setup repeats.

Five separate Vitest runs per variant on Windows, read from the JSON reporter's per-test
duration, put the original notification test at 0.9–25.4 ms (median 13.2) and the conversion
at 6.1–11.0 ms (median 7.6). Samples this small and this noisy support no speedup claim; the
original slept only 2–4 ms. The real saving is the bundle cancellation test's fixed 100 ms
pause, about 100 ms per uncached `core` run, and the fallback timeout case's 50 ms in `npm`.
Parallel workers and Turbo cache hits shrink that
further at suite level. The gain that matters is determinism: assertions at exact boundaries,
and timeout tests that cover a ten-second ceiling without waiting ten seconds.

### Host timing that stays live

`TestClock` replaces Effect's `Clock` and nothing else. The Undici dispatcher's connect
ceiling, and process exit after an unanswered connection, need a live test against a local
fixture that withholds the handshake, with an outside watchdog on process exit. A public
blackhole address would make the test depend on the network it runs on. Effect interruption
alone does not show that the socket closed, so request abort also needs a live test against a
local server. Neither has timing coverage today.

The renderer's `setInterval` needs one small Node test for `.unref()` and event-loop exit,
and a browser test for numeric timer handles and disposal; frame and ETA assertions stay in the
injected harness. `cli-core/src/run.ts` reads `Date.now` for summaries: keep asserting a
nonnegative elapsed value, or inject the time source if an exact value is ever needed. The web
runner's `setTimeout(2000)` copy feedback belongs to DOM tests, which can use Vitest's fake
timers. Do not turn host fake timers on around Effect or Node networking; two independent fake
clocks would hide what the live tests exist to show.
