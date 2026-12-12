# Requirements

The canonical statement of what `packall` must do and what properties it must hold. Covers
the CLI and the website, which are two adapters over one engine.

A requirement is stated here and nowhere else. The source carries the _reason its code is
shaped the way it is_ and says nothing about the requirement behind it — see
[What lives here, and what lives in the source](#what-lives-here-and-what-lives-in-the-source)
for the four rules that decide which is which.

**Status marks.** ✅ implemented and tested · ⚠️ implemented, with a documented limit ·
○ decided, not built.

---

## Origin

`packall` is a rebuild of [`arti-bundle`](https://www.npmjs.com/package/arti-bundle), with some improvements. They are recorded because most of the functional
requirements below exist to answer one of them, and because "why is this not just
`npm pack`" is the first question anyone asks.

| #   | Defect in `arti-bundle`                               | Answered by |
| --- | ----------------------------------------------------- | ----------- |
| 1   | Cannot bundle multiple packages simultaneously        | FR-1        |
| 2   | Cannot bundle a range of versions                     | FR-2        |
| 3   | No progress status                                    | FR-3        |
| 4   | Hangs indefinitely with no network                    | FR-4, NFR-4 |
| 5   | Bundles in the current directory; no cleanup on crash | FR-5        |
| 6   | Cannot be pointed at a `package.json`                 | FR-6        |
| 7   | Registry-agnosticism undocumented and unclear         | FR-8, NFR-1 |

**The audience is the constraint behind all of them.** The user is bundling software for a
network that does not trust the internet — an air gap, a firewall, or a review process —
and is usually one of the few people who can carry anything across. A bundle that is
silently incomplete is the worst possible failure, because it is discovered at the far end
by somebody who cannot go back and fetch the missing package.

---

## Functional requirements — the engine and CLI

### Input

**FR-1 — Multiple specs in one run.** ✅
Any number of package specs bundle together with a single deduplicated dependency closure.
Specs are `lodash`, `react@18.2.0`, `@babel/core@^7`, `typescript@next`.

**FR-2 — Range expansion.** ✅
`--all-versions` expands a semver range to every published matching version, each as its own
importable root. `--max-versions N` keeps the N newest. `--include-prerelease` lets
prereleases satisfy ranges.

**FR-6 — `--file` accepts two shapes, detected by content.** ✅
A `package.json` (bundles its dependencies; `--prod` skips devDependencies) or a lockfile.
Detection is by content rather than extension, so `--file deps.json` does the obvious thing. A
lockfile is checked for first, because `package-lock.json` and `package.json` are both JSON
objects and only the content distinguishes them. `--file` refuses anything else with an error
that names `--spec-file`.

`--spec-file` reads a newline-delimited spec list with `#` and `//` comments. It takes a file of
any name, repeats, and combines with `--file`. `--dry-run` echoes it as its path.

**FR-7 — Lockfiles pin the whole graph.** ✅
`package-lock.json` (v1–v3), `npm-shrinkwrap.json`, `pnpm-lock.yaml` (v5, v6, v9) and
`bun.lock` bundle the exact versions they pin. `--lockfile` takes `detect` (default), `off`,
`npm`, `pnpm`, `bun`, or a path.

Pinning applies to **every edge, not only the roots**. A transitive edge re-resolved against
the registry would grow a version CI never installed — lock `tslib` at 2.6.0, let something
depending on `tslib@^2` be re-resolved, and the bundle gains a second copy at 2.8.1. So the
lockfile is treated as the graph, not as a set of hints.

The lockfile pins the file's graph and nothing else. Specs given beside `--file`, typed or
read from `--spec-file`, resolve on their own, dependencies included, and the two graphs merge
by package key. `packall --file package.json react` bundles the locked `react` and the newest
one, and a package both graphs hold at one version is downloaded once. The summary counts the
specs the lockfile did not pin.

The result is an ordinary resolution, so layout, archiving, the manifest and the summary
cannot tell which path produced it.

In a monorepo the search walks up to the repository root and then scopes to the workspace
member that went looking. Gaps fail the run and name every affected package.
`bun.lockb` and `yarn.lock` are recognised and named in the error rather than failing as
unparseable input.

**FR-20 — Unfetchable dependency edges are classified, reported and skipped.** ✅
Aliases, git URLs, tarball URLs, `file:` links and `workspace:` protocols cannot come from a
registry. Each is classified and named rather than crashing the run or silently producing a
bundle that will not install.

### Resolution and selection

**FR-13 — Every platform by default.** ✅
Packages with native code publish their binary as a set of sibling packages, one per
platform, listed in `optionalDependencies`; npm installs only the matching one. A bundle
built on a Mac with non-matching optionals skipped installs fine on that Mac and **fails on
the Linux CI box inside the firewall** — which is the only place it matters. So the default
is every platform and narrowing is opt-in, via `--platform win32 --platform linux`
or `--platform linux-x64`. An OS on its own means every architecture for that OS.

`--platform` accepts commas, spaces, and repetition interchangeably. Whitespace counts as a
separator because PowerShell turns an unquoted `win32,linux` into the single argument
`"win32 linux"`.

**FR-21 — Roots that resolve to one package are deduplicated.** ✅
`react`, `react@latest` and `react@19.2.8` are three roots and one package. Deduplicated by
name and resolved version at the roots only; packages inside an archive are already
deduplicated by resolution. Keyed by name and version rather than by archive file name — see
FR-22, which pulls the opposite way.

### Output

**FR-11 — Four output layouts.** ✅
`per-spec` (default) writes one archive per distinct root; `single` writes one deduplicated
archive; `dir` writes an unpacked tree; `flat` writes every tarball into one directory with
nothing nested. `--archive-name` names the `single` archive.

**FR-12 — Registry layout, so importing needs no path rewriting.** ✅
Entries inside a bundle sit at `lodash/-/lodash-4.17.21.tgz` and
`@babel/core/-/core-7.24.0.tgz` — the path structure in every `dist.tarball` URL npm
publishes. That is what makes one tree import into Artifactory, Nexus and Verdaccio without
translation. A scoped package's file name drops the scope.

**FR-22 — Per-spec archive names keep the scope, and collisions refuse.** ✅
`@types/react@19.2.18` → `@types-react@19.2.18.tgz`. The scope's `@` **stays**, which makes
the scoped-against-unscoped collision impossible by construction: an unscoped npm name may
not begin with `@`. Flattened, `@something/somewhat` and `something-somewhat` are one file
name at one version — two packages, one path, the second landing on the first, and the run
reporting two artifacts for the one file that survived.

The version joins with `@` rather than `-` because `foo-bar-1.0.0` is ambiguous by eye. A
deliberate divergence from `npm pack`, which flattens and therefore has the collision.

It does not rule out _every_ collision — `@a/b-c` and `@a-b/c` still meet — so the run
**refuses before downloading anything**, names both specs and the file they want, and points
at `--layout single`. The check runs under `--force` too: that is permission to replace what
was already in the directory, not to let one run overwrite itself.

**FR-23 — `flat` layout keeps the scope in the file name.** ✅
`flat` exists for tooling that globs `*.tgz` out of one directory rather than walking a
registry tree. With the directories gone the file name is all there is to tell two packages
apart, and the registry file name drops the scope — `@types/node` and `node` would both be
`node-20.0.0.tgz`, and the second would land on the first. So `flat` names files by the same
rule as a per-spec archive (§ FR-22): `@types-node@20.0.0.tgz`.

The name is free to differ because nothing reads it on the way back in — `npm publish`
takes a package's name and version from the `package.json` inside the tarball. The tarballs
themselves are the registry's own, unmodified. The residual `@a/b-c` against `@a-b/c`
collision **refuses before downloading anything**, as it does for per-spec.

**FR-5 — Nothing is written outside the output directory.** ✅
Every intermediate file lives in a scoped temp directory, so the scope closing — on success,
on failure, or on Ctrl-C — takes the whole staging tree with it. The working directory is
never touched.

**FR-15 — Overwrite policy.** ✅
`--force` replaces, `--no-force` refuses, and omitting it asks once per colliding file —
because the answer genuinely differs per file when refreshing one package in a directory
holding a dozen. Enter keeps the existing file. Replacing it or all remaining files
requires an explicit selection. `--force-spec` names specs to replace regardless.

For `dir` and `flat`, keeping `bundle-manifest.json` skips the whole bundle. The prompt
states this consequence. The run asks no more overwrite questions, leaves the output tree
untouched and exits successfully with no written paths. Keeping only `IMPORT.md` preserves
the guide while the rest of the bundle is written.

Without prompts the command refuses a collision unless `--force` or `--force-spec` covers
it. `--yes` keeps its original meaning of taking defaults.

`--out` defaults to the current directory and guards the files a run would overwrite, not
whether the directory is occupied, so an output directory can accumulate bundles.

**FR-10 — Every bundle carries a manifest.** ✅
`bundle-manifest.json` is the audit trail. Before anything is imported into a corporate
registry somebody is usually required to answer "what exactly is in here and where did it
come from" — the manifest answers that without unpacking a single tarball.

### Integrity and the network

**FR-9 — Every tarball is checksum-verified before it is written.** ✅
A bundle is a supply-chain artifact imported wholesale into a corporate registry, so "the
bytes I got are the bytes the registry promised" is the one property worth being strict
about. A failed check **discards the download** rather than warning and carrying on.
SHA-1, SHA-256, SHA-384 and SHA-512 — exactly what npm publishes. `--no-verify` opts out.

**FR-4 — Nothing waits longer than `--timeout`.** ✅
One number, defaulting to 10000 ms, bounds every wait: the connect phase, the preflight
check, and each request. A preflight check runs once before any real work, so a dead
registry is reported in seconds rather than discovered mid-download.

The request ceiling bounds how long the registry may stay **silent**, not how long a
download may take — the response body is read outside it — so a large tarball over a slow
link is unaffected.

**FR-19 — Retries are limited to genuinely transient failures.** ✅
Capped exponential backoff with full jitter, `--retries` deep. A 404 on a package name is a
permanent answer; retrying it three times only makes a typo take twelve seconds to report.
404s, authentication failures and integrity mismatches are never retried.

**FR-8 — Registry-agnostic.** ✅
See NFR-1. `--registry` is a list, split by ecosystem prefix, and each ecosystem reads its own
entries. `--rewrite-tarball-host` fetches a tarball from the registry that answered for its
package rather than from the URL the packument returned.

**FR-14 — `.npmrc` discovery, per-scope registries and auth.** ✅
npm's own precedence order, highest first: `$NPM_CONFIG_REGISTRY` (the default registry and
nothing else), an explicit `--npmrc`, `$NPM_CONFIG_USERCONFIG`, `./.npmrc`, `~/.npmrc`. The
environment outranking an explicitly named file is npm's rule, not a convenience — `--npmrc`
names a file, and the environment beats every file. A bare `--registry` outranks all of it for
the default registry and leaves a `@scope:registry` line in force. A `@scope=` or `*=` entry
outranks that line too.

This is why pointing the tool at a corporate registry usually needs no configuration at all:
the machine already has it. Per-scope registries mean one run can pull `@acme/*` from an
internal Artifactory repo and everything else from a public mirror, and a `@scope:registry`
in a file still wins for its own scope regardless of the environment. Bearer and basic auth
via npm's nerf-dart prefix matching. TLS trust — `strict-ssl`, `ca`, `cafile` — is read from
the same files, because a registry behind an internal CA is the common case.

npm's global (prefix-level) config is not consulted: it almost never carries registry
credentials and locating it reliably means shelling out to npm.

Missing files are not an error. A developer with no `.npmrc` anywhere gets the public
registry and a working tool, not a stack trace.

### Reporting and interaction

**FR-3 — Progress reporting in two modes.** ✅
A live line on stderr shows a spinner, counts, bytes, elapsed time and ETA. Plain
progress writes one line per milestone. Use it for CI, redirected input or diagnostics,
non-interactive runs, `TERM=dumb`, `--accessible` and terminals under 80 columns. Color
is independent of motion. `--no-color` and nonempty `NO_COLOR` disable styling.

The interactive line is redrawn **on a timer as well as on events**, because the waits worth
reassuring somebody about are exactly the ones that emit no events — the preflight check
against a dead registry produces nothing at all for ten seconds. A still line is
indistinguishable from a hung process.

**FR-16 — The tool asks when the answer is not knowable in advance.** ✅
Questions need terminal stdin and stderr. Piped stdout can still carry a result while
stderr shows questions. CI, JSON, dry runs, `--yes` and `--non-interactive` never ask.
A terminal without redraws offers numbered choices. The wizard requires redraws.

- **Lockfile**, under `--interactive` when the manifest has a lockfile candidate.
- **Layout**, above `--layout-threshold` archives or at 2× duplication. Not gated behind
  `--interactive`. Passing `--layout-threshold N` switches at N without asking; omitting it
  asks at 20; `0` does neither.
- **Platforms**, under `--interactive`, from what the resolution actually contains — you
  cannot know that `tsdown` ships eight platform bindings until something has resolved it.
- **Overwrites**, per FR-15.

Never prompt when the user was explicit, when nothing is listening, or when the saving would
be negligible. At a live question, Ctrl-C, standalone Escape, explicit cancellation or
end of input before submission stops the whole run with exit `130`. An ended input stream
gets a brief explanation on stderr. No tentative answers are applied. A submitted empty
line accepts the displayed default. A terminal I/O failure exits `1`.

**FR-17 — `--dry-run` resolves and reports without prompting or writing outputs.** ✅
The text preview prints the command to fetch the selection when all arguments can be
written literally for Bash, PowerShell and cmd. It preserves the selected ecosystem
and input paths. If an argument needs shell-specific quoting, omit the whole suggestion,
including its companion. Tell the user to repeat the same options without `--dry-run`
and keep the reported lockfile or `--lockfile off` when applicable. A rerun can prompt
and resolve unpinned specs again.
The receipt for a completed run names its destination and distinguishes newly written,
replaced and kept files. A run that writes nothing says so. The tool cannot infer a
destination registry for an import.

**FR-18 — `--json` emits a machine-readable summary on stdout.** ✅
The summary only gains fields. A failure writes nothing to stdout, and its last line on stderr
is one JSON document with a stable `code`, a redacted message and a named context. A command
line the parser refuses produces the same document. Nothing else reaches either stream, so a
warning goes in the document and not on stderr.

Success reports `outDir`, an outcome of `planned`, `written` or `unchanged`, and the
artifacts actually written. `kept` and `skippedSpecs` report separate reasons for omissions.
For compatibility, `packages[].tarball` retains the advertised URL. The file entries strip
user information but can still carry tokens in a path or query. Treat results as sensitive.

---

## Functional requirements — the website

**FR-W1 — One app, docs and runner together.** ✅
Fumadocs on TanStack Start. Eleven authored pages and the generated API reference; 21 pages
prerender to static HTML.

**FR-W2 — `/run` executes the real CLI, not a reimplementation.** ✅
The browser composes an argv array and hands it to `Command.runWith` — the same entry point
the installed commands use, minus the part that reads argv from a process. Same parser, same validation,
same errors, same handler, same renderer, same summary. See NFR-3.

**FR-W3 — Full client-side bundling with downloadable artifacts.** ✅
Real resolution, download, verification and archives. Not a simulation: npm's registry sends
`access-control-allow-origin: *` on packuments and tarballs.

**FR-W4 — `/run` is a shell, not a form with a log panel.** ✅
`just-bash` supplies a real bash — parser, expansions, pipelines, redirects, `ls`, `cat`,
`echo`, `mkdir` — over a virtual filesystem, and `packall` is registered as an ordinary
command. So `packall --help | head -20` and `packall ms@2.1.3 --out ./b && ls b` work, and
none of them is a case the page handles.

The shell gives a command the same input for an empty pipe, `< /dev/null` and an idle
keyboard. It also gives no indication of `2>`. Diagnostics go straight to the terminal so
live prompts work. Use `--non-interactive` to suppress questions in these cases.

The command table is an **allow-list**. Out: what cannot work in a browser (`gzip`,
`gunzip`, `zcat`, implemented on `node:zlib`), what nests a shell in a shell (`bash`, `sh`),
and what blocks the single queue that draws the prompt (`sleep`, `timeout`). A command that
is registered but cannot run is worse than one that is absent.

`tar` is ours, and it is the counterpart to the paragraph above rather than an exception
to it. `just-bash`'s own refuses to run in a browser, which had left the page unable to
open the one format it produces. What kept `gunzip` out was `node:zlib` rather than
compression: a browser has had `CompressionStream` and `DecompressionStream` for years,
and Effect's `Tar` already packs every bundle on the way out — so nothing was missing but a
command built on the right things.

**FR-W4.1 — A bundle can be opened where it was written.** ✅
`tar -tzf react-19.2.8.tgz` lists what a run put in an archive and `tar -xzf` unpacks it,
so verifying a bundle does not mean downloading it first and finding another computer.

**FR-W5 — The URL is the command.** ✅
Query parameters mirror the flag names —
`/run?spec=react@18.2.0&spec=lodash&layout=single&platform=win32,linux` — so a refresh keeps
the command and sharing is copying the address bar. Diffable and hand-editable. There is no
save or load: the URL is the only place a command is kept.

Only the command travels. The tab — the shell's filesystem, attached files, terminal output
and artifacts — is not serialisable and ends with a refresh, which the page says in one line
before anybody finds out by pressing F5. A link that restored artifacts would be claiming a
run that did not happen.

A parameter is validated against the flag it names, so one bad parameter costs that
parameter rather than the command. `--registry` is withheld: a corporate
registry host is environment-specific data that should not leave the network it belongs to.
`--registry-fallback` is withheld with it, because a link cannot carry the list it applies to.
Flags naming files travel with a caveat — the path travels, the file does not — because
dropping them silently produces a link that runs a _different command_ than the one shared.

**FR-W6 — Attached files are read in the page.** ✅
`package.json`, lockfiles, spec lists and `.npmrc` are parsed client-side. See NFR-5.

**FR-W7 — Controls are generated from the CLI's own descriptors.** ✅
All 32 flags. Controls are chosen by meaning rather than by type: a default-on boolean is a
switch whose off position emits `--no-x`; `--force` is three-valued because absent means
"ask", which is not `--no-force`; repeatable flags are chips. Dependencies disable rather
than hide.

**FR-W8 — The CLI's prompts are answered at the terminal.** ✅
`Prompt.Environment` is `FileSystem | Path | Terminal` — no `process`, no raw mode — so the
gap was routing rather than capability. A prompt takes the keyboard from the line editor for
its duration, as a foreground process does in a shell.

**FR-W9 — Artifacts are tracked by provenance and pruned by existence.** ✅
The filesystem layer records what a _run_ wrote, staging excluded by construction, and the
list is re-checked after every command — so `rm bundle.tgz` typed by hand updates the panel
exactly as the trash button does, because the button runs that same `rm`. From two
artifacts the panel gains a filter, and past ten rows — directories count as rows — the tree
scrolls within itself; bulk actions act on what is **shown**.

The bulk download takes an optional ZIP name. Named, it is one archive keeping each
artifact's folder path, with the loose `IMPORT.md` and `bundle-manifest.json` carried
alongside; unnamed, it is one download per artifact. Entries are stored rather than
deflated: a tarball is already compressed, so deflating it again would cost time and save
nothing.

**FR-W10 — Search is static.** ✅
The index is a build-time JSON file queried in the browser. A site whose premise is that
nothing needs a server should not have a dead search box on a static host.

**FR-W11 — The API reference is generated from each package's barrel.** ✅
What a barrel re-exports is the public API; everything else is an implementation detail no
matter how reachable. Generated by turbo's `docs:gen`, gitignored rather than committed.

**FR-W12 — The landing page carries recorded output, not a live terminal.** ✅
Transcripts are real, captured against the real registry and pasted as they came back — not
written by hand and not trimmed, so a changed transcript is a re-recorded one. They are all
`--dry-run`, which is the command worth leading with: it fetches nothing and says how big the
real run would be. The same rule covers the rest of the page's copy: every answer in its
question list is a claim the documentation already makes, because a landing page is the one
place a tool describes itself with nobody checking.

A live terminal on `/` would cost
1.2 MB on the page most likely to be somebody's first, and a working shell is the only thing
anybody looks at once one is on screen — which would leave the argument unread and duplicate
`/run`.

**FR-W13 — Light and dark, and the terminal is in both.** ✅
One set of roles, two sets of values, resolved at use. Not an inversion: a mint bright
enough to read on near-black is invisible on near-white, so each theme gets the green that
carries at its own contrast.

---

## Non-functional requirements

**NFR-1 — Registry-agnosticism by construction, not by flag.** ✅
`Registry` is a service with five operations — `candidates`, `preflight`, `packument`,
`metadata`, `download` — and it is the **only** place in the engine that knows a registry
exists. The engine
reaches it through `Registries`, one `Registry` for each ecosystem in a run. Everything
downstream is written against it. Supporting a registry that does not speak the npm protocol
means implementing that interface and nothing else.

`@packall/npm` implements it for the plain npm registry protocol — which is what Artifactory,
Nexus, Verdaccio, GitHub Packages and registry.npmjs.org all serve, so one backend covers every
npm registry this tool has been pointed at. `@packall/pypi` implements it for Simple API indexes,
in PEP 691 JSON or PEP 503 HTML.

**NFR-2 — Main entry points must stay browser-safe.** ✅
Importing `@packall/npm/command` or `@packall/pypi/command`, or the main entry of `@packall/core`,
`@packall/npm`, `@packall/pypi`, `@packall/cli-core` or `@packall/cli`, must pull in no `node:` module and no `process`. Platform
code lives behind a `/node` subpath. The engine reaches the
outside world only through services — `Registries`, `Progress`, `Archiver`, `FileSystem`,
`Path`, `Digest`, `Tty`, `Transport`, `Npmrc` — so the platform lives at the edges.

Enforced rather than remembered: `apps/web`'s tsconfig sets `types: ["vite/client"]`, so
reaching for `process` there is a compile error, and the built client bundle contains zero
`node:` builtins.

**NFR-3 — One implementation, so nothing can drift.** ✅
Three facts are declared once and read everywhere:

| Fact             | Source of truth                           | Read by                                     |
| ---------------- | ----------------------------------------- | ------------------------------------------- |
| The flag surface | `packages/cli-core/src/descriptors.ts`    | the parser, the runner's controls, the docs |
| The public API   | each package's barrel                     | the API reference generator                 |
| The tool itself  | `@packall/cli` and `@packall/npm/command` | the terminal and the browser alike          |

The third is the strongest form: the browser does not reuse pieces of the CLI, it _runs_ it.

The flag surface is declared as **data rather than parser values**, so that presenting the
surface — a docs page, a form that composes a command — needs no parser. Keeping the two
apart is what makes one declaration serve both; see [decisions.md](decisions.md) for why the
descriptors are not derived from the `Flag`s instead.

**NFR-4 — A broken network fails fast and loudly.** ✅
Every request races a timeout, a preflight check runs before any real work, and the process
exits when the run says it is done — the connect phase is bounded, because interrupting an
Effect does not close a socket still mid-handshake and a pending socket keeps Node's event
loop alive. The request deadline bounds the wait for response headers. It does not cap
the transfer of a large package or the total duration of a run. Transient failures have
a finite retry budget with backoff.

"One number" is a constraint on the deadlines themselves, not just on the help text: the
preflight ceiling, the connect timeout and the request timeout are derived from each other
rather than configured apart, so there is no arrangement of them in which a progress line
counts towards a deadline that is not the one enforced. A browser cannot bound a connect
phase at all — `fetch` exposes only whole-request abort — so preflight is skipped there
rather than being reported as something it is not.

**NFR-5 — Files attached in the browser never leave the tab.** ✅
A permanent architectural constraint, not a policy statement:

- No file content, filename, or file-derived package name may reach an analytics or
  error-reporting endpoint — including breadcrumbs and stack-trace context, which is where
  this normally leaks.
- No persistence layer may cache uploads, resolutions or credentials. Nothing goes to local
  storage, session storage, IndexedDB or any cache.
- Share links are built from an **allow-list** of flags, so a new flag is unshareable until
  deliberately made otherwise.
- Credentials are carried as `Redacted`, so an accidental log, a thrown error or a
  serialized state object prints `<redacted>`. They are redacted from terminal output, the
  echoed command and the summary, and wiped when the run ends.
- Telemetry is an allow-list. A package name is logged only if **this run resolved it from
  `registry.npmjs.org`** — "does this name exist publicly" is the wrong test, because a
  private package can share a name with a public one and that is the shape of a
  dependency-confusion attack. Roots only, typed only; file-sourced runs contribute a count
  and nothing else.

The allow-lists are the point: the guarantee holds by construction as flags and events are
added, rather than depending on somebody remembering the rule.

**NFR-6 — Every error is actionable without a stack trace.** ✅
The primary consumer is somebody staring at a terminal on a locked-down network trying to
work out why a download did not happen. An error names the way out where one exists — a run
that outgrows the browser's filesystem names narrowing `--platform`, splitting the packages
after deleting earlier bundles, and running the same command locally. When a browser exposes
no response, the error must name the ambiguity: missing package, browser policy, or network
failure. It must not claim the registry is unreachable or infer a status the browser hid.

**NFR-7 — Everything is testable without a network, a terminal or a clock.** ✅
The `Registry` seam lets the entire engine be exercised against an in-memory registry with
no network and no fixtures on disk. The renderer takes `write`, `now` and its ticker as
options, so every frame it would draw is assertable. Formatting is pure functions, so the
exact bytes the CLI prints are assertable. Argument validation and help require no registry.
A dry run still resolves packages. Process tests run the built commands against a loopback
registry in isolated temporary directories and check both streams and the exit status together.

Underneath that: **the engine emits structured progress events and never writes to a
terminal.** That one separation is what lets the CLI draw a live TTY view, CI print plain
lines, and a test assert against an array of events, without any of the three knowing the
others exist.

The lockfile tests are meaningful for a related reason: the fake registry publishes versions
_newer_ than the fixtures pin, so a resolver that quietly preferred them fails the test
rather than passing unnoticed.

**Reading the coverage number.** `pnpm coverage` is the source of truth — it reports lines
across `packages/*/src` and `apps/web/src`. What is worth writing down is not the figure,
which moves with every commit, but the three things that make it mean something other than
what it looks like:

- **`.tsx` is excluded deliberately.** Pure logic is tested in a node environment and
  browser-dependent code is kept to components, so counting `.tsx` would measure code there
  is no harness for — against a number that could then never improve. Vendored `ui/**` is
  excluded for the same reason.
- **`npm` is the lowest in the repo, and that is the package's shape rather than
  neglect.** What is uncovered is `registry.ts` and the Node-only `.npmrc` loading — the parts
  that need a layer-provision harness. Its pure logic (retry, timeouts,
  npmrc parsing) is covered.
- **The gap between the headline number and `core`'s** is almost entirely the untested
  surfaces listed under _Known gaps_. Closing it is a harness-building exercise rather than a
  test-writing one, which is why writing more unit tests has never moved it much.

**NFR-8 — Stream discipline.** ✅
All three commands answer `--help` and `--version` offline on stdout before loading registry
configuration or validating input files. An empty invocation suggests a spec and a manifest
from the selected ecosystem.

Everything human-readable goes to **stderr**, leaving stdout for results: the `--json`
document, or one path for each artifact a run created or replaced, which `--quiet` keeps. The
help document goes to `Console.log`, the `ERROR` block after a bad flag to `Console.error` —
sending both to one stream either hides the complaint or puts it inside `> help.txt`.
`exit` sets an exit code rather than killing the process, so pending writes still flush —
killing it truncates the very error message that explains what went wrong. A command line or
input that cannot start a run exits `2`, any other failure `1`, cancellation `130`, and the browser
runner exits with the same codes.

`--log-level` filters logs alone. `--quiet` hides progress and the artifact list on stderr,
keeping warnings, errors, prompts, the receipt and requested results. Parser errors,
warnings and retry diagnostics must mask URL credentials, queries and fragments.

**NFR-9 — Each package is downloaded exactly once.** ✅
No matter how many bundles it ends up in. Per-spec archives are assembled by hard-linking
out of one shared download tree, so `per-spec` costs extra disk in the _output_, not extra
network.

**NFR-10 — Tolerant decoding at every untrusted boundary.** ✅
Registry responses, lockfiles and hand-edited `package.json` files all arrive as untyped
JSON, and the rule at every one is the same: drop what cannot be understood, keep the rest.
A bundler that rejects a packument because one published version carries an unfamiliar field
is useless against exactly the private registries it exists to serve. Where tolerance stops
is also declared: a manifest with no tarball URL is not a manifest.

"Tolerated" means one thing across the codebase rather than being re-decided per boundary:
all three read through the same set of decoders, so a packument, a lockfile and a
package.json give way in the same places. The tolerance is per **entry**, not per document —
one numeric value in a dependency block costs that edge and not the block.

**NFR-11 — Archives are byte-reproducible.** ✅
Entries sorted at every level; uid, gid, mtime and mode fixed. The same input packs to the
same bytes on the same backend, on any operating system. The Node and browser archivers write
the same tar, but the gzip around it comes from two implementations, so an archive built in
the browser does not byte-match one built on Node — and diffing the two says nothing about
either.

**NFR-12 — Windows is a first-class target.** ⚠️
`NodeServices.layer` provides win32-aware path handling, so `C:\…` survives; the browser
gets posix, which is correct for virtual paths. `--platform` accepts PowerShell's mangling
of `win32,linux`.

_Known gap:_ signal **delivery** on Windows is untested. The cleanup itself is tested on all
three paths including interruption mid-download; what is untested is the OS half.

**NFR-13 — The browser's memory ceiling must fail legibly.** ⚠️
The tab's filesystem holds 2 GB, chosen here rather than inherited. A cap is what makes a
failure legible — past it the tab's allocator gives out instead, which is a page that vanishes
having written nothing. Every layout keeps a run's downloads and writes a second copy before it
finishes, usually about as large, so a run stops downloading once its downloads pass half the
filesystem. That is a conservative cutoff, not proof: an archive of barely compressed tarballs
can be smaller. A run that stops there, or fills the filesystem, ends with an error and the
ways out. Measured against this site's own manifest: 28 specs, 806 packages, 396 MB downloaded;
`single` peaks around 791 MB, `per-spec` around 1.17 GB.

_Known gap:_ the filesystem cap does not bound the tab's memory. An archive is built in buffers
outside the filesystem's accounting, peaking around three times a run's downloads, and
`download --zip` copies the files several times over, so a tab short of memory can still give
out below the cap.

**NFR-14 — The terminal renders to the DOM.** ✅
So text selection, copy/paste, browser find and accessibility work natively. That was the
whole objection to canvas-rendered emulators.

**NFR-15 — Bundle-size budgets.** ⚠️
`just-bash` is 1.2 MB, in a chunk only `/run` loads and only when a session boots — `/`'s
graph is 15 chunks and does not include it. The terminal is 56.5 KB, route-split.

**The shell's size is accepted, not outstanding.** It was carried as an open question for a
while, and the answer is a judgement about the shell rather than about routing: the argument
for `/run` is that `packall --help | head -20` and `packall ms@2.1.3 --out ./b && ls b` work
without the page handling either as a case (FR-W4), and nothing smaller delivers that. It is
already deferred to session boot and route-split, so there is no lever left short of giving
up the real bash. Reopen only if FR-W4 is reopened.

_Open — the search index._ It is the largest asset after the shell chunk, and the generated
`/docs/api/*` pages are roughly **two-thirds of the indexed text** — they outweigh all eleven
authored pages put together, which is the whole reason this is open rather than closed. It is
fetched on first search rather than on load and parses in single-digit milliseconds, so the
cost falls on whoever searches, not on page load. The lever is excluding or truncating the
generated reference in the indexer, which trades searching the API surface for most of the
index's size — worth pulling only if the index ever moves onto the load path.

To re-measure rather than trust the above: build, then take the size of
`dist/client/api/search` and the share of `docs.docs` entries whose `url` starts with
`/docs/api`. Measure against `vite build` and **not** `vite dev`, which recomputes the index
per request at several seconds cold and looks like a catastrophically slow static index when
it is nothing of the kind.

**NFR-16 — The codebase follows its own documented standards.** ✅
`codebase-structure`, `typescript-conventions`, `react-conventions` and `documentation`, in
`.agents/skills/`. Lint enforces the rules it can express; the rest hold by review.

---

## Known gaps

Carried here so the requirements above are not read as a claim of completeness.

| Gap                                                                       | Bears on |
| ------------------------------------------------------------------------- | -------- |
| Signal delivery on Windows is untested                                    | NFR-12   |
| Intermittent `Z_STREAM_ERROR` from node-tar under parallel turbo tasks    | NFR-7    |
| Search index size — 962 KB, 64 % generated pages                          | NFR-15   |
| `run.ts`, the prompt modules and the Node layers are not unit-tested      | NFR-7    |
| Effect's `cli`, `http` and `process` modules may break in a minor release | —        |

**The `Z_STREAM_ERROR`, in the detail somebody will want next time.** It surfaces roughly one
run in three of a parallel `turbo run check test`, as an **unhandled rejection outside the
tests** — every test passes, and the noise is the whole problem. It did not reproduce under
300 rounds of `tar.create` with the event loop saturated, which is the obvious hypothesis
(zlib streams contending under load) and is now ruled out as the sole cause. It stays open
because an intermittent failure nobody can trigger is worse to "fix" speculatively than to
leave named: a change that makes it stop appearing for a week is indistinguishable from one
that does nothing. Anybody picking this up should start from what is _different_ about the
parallel run rather than from the tar call. node-tar has since been replaced by `Tar.encode`
and zlib, and whether the error recurs is not yet known.

---

## What lives here, and what lives in the source

The `documentation` skill puts project-level requirements in one canonical place and keeps
them out of the implementation. Most of this codebase's comments are **not** requirements,
so applying that needs a line rather than a sweep. These are the four rules the source is
held to.

**A. Doc comments** — `/** */` on an exported symbol. The public contract: behaviour,
constraints, errors, non-obvious semantics. Consumer-visible through IDE hover, the `.d.ts`
and the generated reference, so it must be self-contained and **must never reference
`notes/`** — the reader of a hover card has no repository.

**B. Code comments** — `//`, adjacent to the code. Why _this_ line or block is shaped as it
is. Placed on the thing they guard, not at the top of the file. They may reference `notes/`
when the reason genuinely will not fit, and must still stand alone without following the
link.

**C. Module headers.** Default is none. What a file owns is a consequence of its name and
its exports. A header survives only when a constraint governs the whole file and cannot
attach to any single line. Module doc comments are **not** emitted by
`apps/web/scripts/api-reference.mjs`, so a header is internal and may reference `notes/`
where an exported symbol's TSDoc may not.

**D. Requirements.** Product-level requirements live here and the source says nothing —
**no pointer.** A `See notes/requirements.md § FR-n` line is a second copy of the fact that
a requirement exists, and it has to be edited when the note moves.

**The line between B and D.** A comment stays if it explains why _this code_ is shaped as
it is — a contract, a trap, a non-obvious behaviour, a rejected alternative. It moves if it
states what the _product_ must do, and a reader of the surrounding code would be no worse
off without it.

**What always survives.** Comments whose deletion makes the code look removable: a
workaround, an ordering constraint, a guard that reads as redundant, a value that must be
exactly this one. Cut those and the next reader reintroduces the bug. [traps.md](traps.md)
is the long form of most of them, and many of these comments are its in-code anchors.
