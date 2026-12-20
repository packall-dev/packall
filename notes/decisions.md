# Decisions

What was settled, and what the alternative was. A decision is here because the code alone
does not explain it: the shape that got built is visible, the three that did not are not.

For what the tool must do, see [requirements.md](requirements.md). For the bugs that cost a
day to find, see [traps.md](traps.md). For how the documentation is organised, see
[documentation.md](documentation.md).

## The npm manager runs the selected executable directly

[Vite+](https://viteplus.dev/guide/package-management) translates one install command for
npm, pnpm and Bun. It can infer a manager from a workspace and download the selected version.
Packall needs each tool's lock-only command, including UPM's separate lock command. Calling
the installed executables directly keeps manager-specific arguments intact and lets us report
a missing executable without downloading a toolchain. We maintain the flags for each tool.

The manager writes the lock in a temporary directory. Packall walks the pinned graph and
fetches the original registry archives. This preserves nested versions, package metadata and
published checksums. It also means the consumer needs a registry or local file references
for the transitive dependencies. A copied installation would depend on the producer's linker
and platform.

## The table

Several of these were revised while building, and the revision is the interesting half —
it is recorded as _"X, revised from Y"_ rather than as X alone.

| #   | Decision                      | Outcome                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Docs framework                | **Fumadocs on TanStack Start** — one app, docs and runner together                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2   | Browser execution             | **Full** — real resolution, download, verification and archives, client-side; artifacts are downloadable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 3   | Flag metadata                 | **Declarative descriptors in `@packall/host/cli`**, revised from `core` — which has no business knowing about `--no-optional`. The CLI builds Effect `Flag`s from them; the web app builds controls and the reference page renders from the same data                                                                                                                                                                                                                                                                                                                                                                                |
| 4   | Interactive prompts           | **Carried, in the terminal**, revised twice from "not supported". `Prompt.Environment` is `FileSystem \| Path \| Terminal` — no `process`, no raw mode — so the gap was routing rather than capability: a prompt takes the keyboard from the line editor for its duration, as a foreground process does                                                                                                                                                                                                                                                                                                                              |
| 5   | Browser-only code             | **Lives in the web app, and is _only layers_.** The web app runs `@packall/cli` itself rather than reassembling the engine                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 6   | Hashing                       | **Effect's `Digest`**, revised from a `Hasher` service of our own — Effect already ships that service. See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 7   | Multi-artifact downloads      | **A `download [--zip <name>] <path>…` command, plus a panel that runs it.** The shell has files, so getting one out is a command like any other, and the panel runs that same command rather than saving files a second way. Revised twice from "no zip": first for bulk downloads, then to let a _folder_ be an argument to `--zip` — a browser saves files, so a folder can only leave as an archive, and `--zip` is where the name for one already comes from. Bare `download bundles/` still refuses, because without `--zip` there is no archive to put anything in. Still no folder picker — `--out` already makes directories |
| 8   | `--registry` / `--npmrc`      | **Composable, and attempted.** An uploaded `.npmrc` is parsed client-side so private registries can be reached where they permit it. No credential _fields_ — the file is the only input                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 9   | Runner route                  | `/run`, with query-parameter share links through TanStack Router's own typed search params. Withhold `--registry` and `--registry-fallback`. Specs travel once via `?spec=`. File flags travel with a caveat, and `--out` travels plainly                                                                                                                                                                                                                                                                                                                                                                                            |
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
| 21  | `flat` layout file names      | **For npm, the same rule as its archives.** A flat directory has only the file name to tell two packages apart, and the registry name drops the scope. Nothing reads the name on import, so keeping it is free. See below                                                                                                                                                                                                                                                                                                                                                                                                            |
| 22  | Renaming artifacts            | **In the tree, through `mv`.** A row edits its own name and the panel issues the command the prompt beside it would have taken, so there is one implementation and it is the shell's. The list then follows the **file** rather than the path: the in-memory filesystem hands out a stable token per file, `mv` preserves it across a rename of the file _or of a directory above it_, and reconciliation looks it up. Keyed on paths instead, tidying up would have read as a deletion — and `mv bundle.tgz offline.tgz` typed at the prompt would have silently emptied the panel                                                  |

## Ecosystem decisions

| #   | Decision                                                                                                                                           | The alternative not taken                                                                                                                                                                                                                              |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 23  | **Simple API, never a subprocess**                                                                                                                 | Invoking `pip` or `uv`: a fraction of the work, and it takes `/run` down with it (FR-W2, FR-W3, NFR-2)                                                                                                                                                 |
| 24  | **Simple API JSON first, HTML as fallback**                                                                                                        | JSON only, which leaves out indexes that serve only HTML                                                                                                                                                                                               |
| 25  | **`--ecosystem`, alias `-e`. Ids name the registry**                                                                                               | `--manager`, which promises a package-manager subprocess. Tool names such as `pip`, which the command names would inherit                                                                                                                              |
| 26  | **Ecosystem named by a `<id>:` prefix on the spec**                                                                                                | A key-value flag (`react@19.x=npm`): `=` is load-bearing inside PEP 440                                                                                                                                                                                |
| 27  | **`packall` mixes. `npmb` and `pypib` are fixed and take no `--ecosystem`**                                                                        | Fixed commands that only state a default and still accept other prefixes, which gives two ways to run a mixed bundle                                                                                                                                   |
| 28  | **Bare means the default, for specs and files. Content never switches the ecosystem**                                                              | Letting unambiguous file content decide under bare `packall`, which makes a file's contents change what an unchanged command bundles                                                                                                                   |
| 29  | **A prefix prints only off the default. Each ecosystem formats name and version**                                                                  | Prefixing everything (noise in every single-ecosystem run), or only what the user typed (ambiguous transitive packages)                                                                                                                                |
| 30  | **Printed commands use the typed name. `--dry-run` adds the `packall` equivalent**                                                                 | Always printing `packall -e <id>`, which shows `pypib` users a command with a flag `pypib` rejects                                                                                                                                                     |
| 31  | **PEP 508 only. No `@` pin for PyPI**                                                                                                              | An `@` synonym for `==`, which saves no quoting and overlaps PEP 508 direct references                                                                                                                                                                 |
| 32  | **`--python` as its own flag, defaulting from `requires-python` and the supported series with wheel coverage**                                     | `--ecosystem pypi=3.12`, which overloads a selector. Defaulting to the newest interpreter, which silently under-bundles for older targets                                                                                                              |
| 33  | **Resolution per root and environment. Each edge's best match plus the version satisfying every edge**                                             | One version per name across the bundle, which reports conflicts that each environment alone would not have                                                                                                                                             |
| 34  | **Use `@renovatebot/pep440` for version parsing and ordering**                                                                                     | Vendoring a copy, which stops receiving fixes. Writing one, which the library's size suggests is larger than it looks. It reads and orders versions. Match specifiers in `packages/pypi/src/versions.ts`                                               |
| 35  | **The size threshold for every ecosystem: omitted asks or warns, passed is a limit `--yes` keeps**                                                 | PyPI only, which leaves npm's 262 MB+ closures unguarded. Refusing whenever nothing can be asked, which breaks working CI                                                                                                                              |
| 36  | **Sizes an index omits are learned by ranged `GET` on platform-variant files**                                                                     | Skipping the guard without sizes, which disables it on the indexes where a bundle's size is hardest to check afterwards                                                                                                                                |
| 37  | **One `--file`. Spec lists move to a repeatable `--spec-file`**                                                                                    | A repeatable `--file`, whose `--lockfile` and `--prod` would have no single target. Name-based spec lists (`specs.txt`)                                                                                                                                |
| 38  | **Specs resolve independently of `--file`. The graphs merge and dedupe by key**                                                                    | Refusing specs beside a lockfile, which blocks bundling a project plus one extra package                                                                                                                                                               |
| 39  | **Structured files by content. Text files follow the default ecosystem, any name**                                                                 | Recognising `requirements.txt` by name, which makes renamed files fail                                                                                                                                                                                 |
| 40  | **`--lockfile detect` asks about multiple locks or fails when it cannot ask**                                                                      | A fixed priority order, which silently picks one of two locks that may disagree                                                                                                                                                                        |
| 41  | **Refuse `Pipfile` and recommend an export**                                                                                                       | Detecting the lock beside it, which makes an unreadable file work only when something else is present                                                                                                                                                  |
| 42  | **Prefer lock readers to vendor manifest dialects. Only pylock and uv are supported so far**                                                       | Reading only `pylock.toml`. A lock is a schema reader, and `locked-resolve` already fetches the metadata a lock omits                                                                                                                                  |
| 43  | **`setup.py` refused**                                                                                                                             | Regex or AST scraping, which silently under-bundles                                                                                                                                                                                                    |
| 44  | **Wheel filenames verbatim**                                                                                                                       | `flatName`, for consistency with FR-22. Pip will not install the result                                                                                                                                                                                |
| 45  | **Internal keys always carry the ecosystem. The API exposes the parts as fields**                                                                  | Leaving npm keys unprefixed, which gives one ecosystem a special form in `core`                                                                                                                                                                        |
| 46  | **No `--ecosystem-layout`. Nest all ecosystems when a tree contains several**                                                                      | A three-mode flag whose `prefix` mode differs from nesting in one layout only. Leaving the default at the root, where npm's `pypi` and `simple` packages collide                                                                                       |
| 47  | **Ecosystems never know a run is mixed**                                                                                                           | Passing a mixed-run mode into each ecosystem, which makes every new ecosystem re-implement nesting and prefixing                                                                                                                                       |
| 48  | **One router service. Backends selected by data**                                                                                                  | `provideService` per package. The backends hold transports and caches that must outlive a node of the walk                                                                                                                                             |
| 49  | **The seam grows with its first real use: move existing npm rules, then extend as PyPI needs them**                                                | Designing PyPI's methods npm-only, which fixes guesses the PyPI backend then has to break. Leaving npm's rules in `core` until PyPI needs each one, which lands PyPI code beside them first                                                            |
| 50  | **One command with a selector flag**                                                                                                               | `Command.withSubcommands`: a subcommand asserts one ecosystem per run, and turns `descriptors.ts` into a tree the parser, web form and docs all follow                                                                                                 |
| 51  | **Three targeting axes shared across ecosystems**                                                                                                  | A flag set per ecosystem. Record the discriminator: add a flag only for a true cross product                                                                                                                                                           |
| 52  | **Manifest v2 for every bundle, one entry per package with `files[]`**                                                                             | Additive v1 fields with `null` paths, which old readers misread silently. One entry per file, which repeats identity and reasons per wheel                                                                                                             |
| 53  | **`--json` only gains fields. `bundleCommand` stays**                                                                                              | Reshaping them, which breaks scripts and embedders for no design need                                                                                                                                                                                  |
| 54  | **`@packall/cli` supports Node `^22.22.2 \|\| ^24.15 \|\| >=26`**                                                                                  | Keeping `>=20.11`, a range nothing tests and a dependency rejects                                                                                                                                                                                      |
| 55  | **The ecosystems work ships in one planned `latest` minor after the [release gates](documentation.md#ecosystems-release), with PyPI experimental** | `beta` prereleases from `next`, which keep a second release line and its sync order going for months. Releasing npm's changes first with PyPI gated, which makes npm users take one breaking release before PyPI is usable and another for manifest v2 |
| 56  | **`core` names no ecosystem. A rule two ecosystems answer differently is a method on the seam**                                                    | A branch per ecosystem inside `core`, such as wheel tags beside `os`/`cpu` in `platform.ts`, which makes every new ecosystem a change to `core`                                                                                                        |
| 57  | **`core` walks the graph. The ecosystem answers at each node**                                                                                     | Each ecosystem resolving its own roots, which turns one walk into one per ecosystem before any ecosystem needs a different algorithm                                                                                                                   |
| 58  | **Edges and manifests carry opaque metadata, typed by parameters of `Ecosystem`. An edge also carries its printed label**                          | Named fields per ecosystem on the manifest (`peerDependencies`, `os`, markers), which `core` then has to know. An assertion in each ecosystem, which the parameters make unnecessary                                                                   |
| 59  | **A flag one ecosystem owns is that ecosystem's option. `--platform` is read once and handed to each**                                             | Fields on `core`'s options (`python` and `sdist` beside `optional` and `peer`), which grow with every ecosystem                                                                                                                                        |
| 60  | **Commands are built from ecosystem plugins**                                                                                                      | An enum of ids and per-ecosystem imports in the CLI, which makes a new ecosystem a change to the factory, the help and the web form                                                                                                                    |
| 61  | **`--registry` lists registries per ecosystem, most specific first. A bare value replaces only the default**                                       | One `--registry` that overrides every source, which cannot send one scope elsewhere and drops the `.npmrc` scopes a mirror does not carry                                                                                                              |
| 62  | **Registry fallback is `--registry-fallback`: off by default, on "not found" only, never merging versions**                                        | Falling back whenever two registries are given, which asks a public registry for a private name that is missing. Choosing the best version across registries, which lets a public version outrank a private one                                        |
| 63  | **An unfinished ecosystem ships behind `--experimental <name>`. A command that is only that ecosystem prints a notice instead**                    | A notice alone, which a user learns to ignore before a bundle that looks complete reaches the restricted network. Leaving the ecosystem out of the release, which leaves nothing to try before it graduates                                            |
| 64  | **`--experimental` knows only what is experimental now, and warns on any other name**                                                              | Failing on an unknown name, which breaks a script on the day its feature graduates. Keeping graduated names in the list, which needs a cleanup in every release. `--experimental-strict` makes the warning an error                                    |

## Ecosystems and registries

npm can return every version's dependencies in a packument. A Simple API project page
lists files. It can take several more requests to learn the edges of even one version.
`Registry` handles that I/O. `Ecosystem` decides which files can speak for the version,
which versions match, which edges matter and how to write the result. Moving npm's
existing rules first exposed which new methods the second backend needed.

The router selects by id so each backend's transport and caches live for the run.
Only the originating ecosystem interprets its edge and package metadata. Core carries
conditions and features, including extras, through the walk. It can report a reason using
the edge's label without knowing what it means. Only core sees other ecosystems when it
merges results, prefixes labels, nests files and assembles `IMPORT.md`.

Keep the registry fields that callers already supply. `PackageDist.tarball` holds the file
URL for wheels and sdists too. Core uses it to identify files. npm alone uses the optional
`unpackedSize` and `fileCount` to bound download size and reads `Packument.distTags` to
resolve tags. PyPI supplies an empty tag map. Moving those fields would change the public
types without removing any npm logic from the engine.

Manifest v2 puts the URL in `files[].url`. Core reserves `filename`, `path`, `url` and
`bytes` when it projects files for both the manifest and JSON output, ignoring any values
an ecosystem supplies for those keys. This keeps checksums and wheel tags beside the file
they describe without letting metadata replace its path or restore credentials to its URL.

An adapter author can implement `parseSpec(text)` with a plain `SpecParse`, either
`{ _tag: "Parsed", spec }` or `{ _tag: "Invalid", reason }`. Core's routed `parseSpec`
owns the Effect `Result`, restores the original input including any prefix and constructs
`InvalidSpecError`. This keeps routing diagnostics consistent without requiring adapter
parsers to construct Effect values. `readInputFile` and `selectVersions` still return `Result`.

The resolution stays a package list. A trial of `effect/Graph` preserved the npm tree and
took about the same time on 1,497 packages, but still needed key-to-index and edge maps and
a walk per root version. The same package can have different outgoing edges in a pinned
graph and a fresh one. One graph keyed by package loses that distinction.

## Commands and targeting

A subcommand could hide irrelevant flags but would commit the whole run to one ecosystem.
The factory combines plugins and renders help from their examples, file formats and
descriptors. The form dims a flag until its ecosystem participates, so a user can set
`--python` before typing a PyPI root. Actual dependencies between flags still disable controls.

A colon works where `=` would split `numpy>=1.0,<2`. Recognize only registered ids, once,
so URLs, protocols and future coordinates with more colons reach the intended parser intact.
An `npm:` alias inside a dependency value remains the npm reader's concern.

| Axis                    | npm                | PyPI                                          |
| ----------------------- | ------------------ | --------------------------------------------- |
| Platform (`--platform`) | OS, CPU and libc   | Wheel platform                                |
| Runtime                 | No separate target | `--python`                                    |
| Artifact kind           | Tarball            | Wheels and, unless disabled, necessary sdists |

Add a flag for an independent axis. Every Python on Linux and CPython 3.12 on every
platform are both useful. Different spellings of the same platform need translation.
For example, a future Maven adapter might see Netty's `linux-x86_64`, LWJGL's
`natives-linux` and RocksDB's `linux64`. Raw tags let an adapter preserve distinctions the
shared vocabulary cannot express.

Share the target vocabulary and keep matching in each adapter. npm scans ordered lists
on optional dependencies. The first matching negation or wildcard decides, so
`["!linux", "*"]` excludes Linux and `["*", "!linux"]` accepts it. An omitted CPU or libc
skips that list. `All` skips every list. Normalizing up front would allocate even for
those skipped checks. PyPI instead checks each wheel's tags, including architecture
families and minimum platform versions. Enumerate interactive choices separately.
For example, npm's `!win32` admits Linux without naming it as a choice.

## Registry order and fallback

npm tries explicit entries for the scope first. Catch-alls (`*=` or `all=`) replace
everything after those. Otherwise append the configured scope and then the bare entries
or configured default. Preserve input order within a group and the first occurrence of
a URL. PyPI uses the explicit indexes in order or the public index if none were given.

A registry answering for a name owns version selection. Looking for a better version
elsewhere lets a public release displace a private one. Even a name lookup discloses a
private dependency, hence the two guards in FR-37. Report unreachable entries so a user
can see when their mirror will never receive a request.

## Resolving for many environments

At install time pip can ignore extra versions but cannot fetch a missing one. Dependencies
requiring `<3`, `<2` and `!=1.26.20` can need `1.26.19` even when no edge selects it first.
Keep individual matches and seek the common choice. Recompute demands from versions
reachable in the prospective installation, so discarded parents cannot impose phantom
conflicts. Repeat when that choice adds edges. Treat cycles as uncertain. Independent
environments can need incompatible versions legitimately.

`@renovatebot/pep440` handles parsing and ordering, with local segments compared without
lossy numeric conversion. Its specifier tests can misread `===1.*` as a wildcard, miss
zero padding in `==1.0.*` or discard an epoch in `>1.0`. Match in the adapter. Group
equivalent spellings while retaining filenames and original spellings for arbitrary equality.
A version is yanked when all its files are. Prefer a non-yanked match even for a pin.
A yanked final does not block prerelease fallback. Reserve `Exact` for a known version
key inside the walk. Even a typed `==` pin uses specifier rules.

A lock need only encode the pinned graph or set. Registry and file metadata can fill
in file details. This makes a lock reader useful even when supporting the associated
manifest would require emulating its package manager. The supported inputs and limits
are in [FR-29](requirements.md#input).

## The size threshold

One measured numpy version cost 833 MB across targets and 16.7 MB for one. npm's `next`
alone reached 262 MB with its platform packages. A PyPI-only guard would miss that.
The [FR-28 table](requirements.md#resolution-and-selection) keeps unattended workflows
running by default while letting CI enforce a stated budget. The question applies even
outside the wizard because users seldom know the number of variants in advance.

Use the index size, then a conservative bound, then probe if bounds cross the threshold
or a file lacks both. npm bounds compressed tar data from unpacked size and file count,
including headers, padding, end blocks and gzip framing. Counting stored blocks alone
underestimates fixed-code expansion. Recompute platform subtotals by following the same
optional edges that would narrow on a rerun. A mandatory npm tarball stays with its
package. PyPI filters individual files. Count each retained file once in the total.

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

`toText` and `toJson` stay in `@packall/host/cli`. The earlier worry — that the web app importing
the CLI drags in `effect/cli` — dissolves once the browser is _running_ the CLI:
pulling in the argument parser is the point, not a cost.

**This is safe on Windows because of which `Path` layer the CLI provides.** `effect/Path`'s
own exported `layer` is posix-only, and swapping to that would quietly break `C:\…` handling.
`NodeServices.layer` provides `NodePath.layer`, which delegates to the platform's `node:path`
and is therefore win32-aware; `NodePath` also exports `layerPosix` and `layerWin32` if either
is ever wanted explicitly. In the browser, posix is correct anyway — the paths are virtual.

## `.npmrc` discovery is a host property; the npm protocol is not

The same split, applied one layer down. npm's plugin loads the `.npmrc` on every run,
so with the browser running the real CLI that line executes in a browser, where `process`
does not exist. Four Node dependencies were involved rather than the one originally
expected — `homedir`, `process.env` and `process.cwd()` in `load.ts`, and `parse.ts`
defaulting its `env` parameter to `process.env`.

- `loadNpmrc` moved behind **`@packall/npm/node`**, keeping the `homedir` and
  `process` defaults, which are correct there.
- `@packall/npm` declares an **`Npmrc` service**. Node's layer runs npm's search; the browser's parses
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
built on `@tanstack/react-store`, so that arrived transitively. The runner reads the form's store
through it, and nothing has yet wanted a store of its own.

The reasoning that pointed at Effect Atom — that the runner's state _is_ a running Effect —
turned out not to bite. The fiber lives inside `CommandTerminal` for the duration of one run,
and what the rest of the page holds is a values record and an argv array. If interruption,
concurrent runs or run history arrive, revisit it then.

## `@effect/docgen` was evaluated and not adopted

This revises the second half of decision 10. It requires `@since` on every public export, and
here the tag marks only unreleased ones, while `api-history.mjs` dates the rest; it peer-depends on
`typescript@^5` and this repo is on 7; and its markdown is the Effect website's layout. What it is
genuinely better at — type-checking `@example` blocks — has almost nothing to check, since
examples live in the authored pages.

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

**Retry is `Effect.retry` over a `Schedule`,** revised from a hand-written loop. Its `while`
predicate makes the "retry this / give up now" distinction, and interruption, the `Random` service
and the retry metadata the CLI reports come from Effect. See `packages/npm/src/retry.ts`.

## `exactOptionalPropertyTypes` is left to each package

It is not a repository default. Every optional field is already written `?: T | undefined`,
so the distinction it draws would cost churn without buying anything.

## Timing tests: virtual time for backoff, signals for readiness

A wait in a test means one of three things, and each has its own tool:

- **Elapsed time** that the code under test measures with Effect's `Clock`: backoff and
  deadlines. `TestClock.adjust` advances it, and `it.effect` provides a fresh `TestClock` per
  test.
- **Readiness**: a guess that work has reached some point. A `Deferred` (or a `Queue`, for a
  sequence of events) that the work completes when it gets there replaces the guess.
- **Host timers** that Effect's clock does not drive: Undici's connect timer, `setInterval`,
  `setTimeout`, `Date.now`, sockets and browser timers. These stay live or get an injected
  time source.

The alternative was the state before: real sleeps shrunk to a few milliseconds, and pauses long
enough that the work had probably arrived. Those tests could not check a boundary, a backoff
had to be made unrealistically short to keep the suite fast, and a slow machine could fail
them.

### Where it applies

| Test                                                                 | Wait                                     | Now                                                                                                          |
| -------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `npm/test/retry.test.ts`, the `retrying` tests that back off         | Backoff, once a jittered 1–2 ms policy   | A 100 ms policy with jitter pinned to its ceiling; each retry is taken from a `Queue` and its delay advanced |
| `npm/test/timeouts.test.ts`                                          | The `withTimeout` ceiling                | Four `TestClock` cases, including a failure that must not wait out the ceiling                               |
| `npm/test/registries.test.ts`, "stops on a timeout under a fallback" | A live 50 ms request ceiling             | The fake client signals when asked; the test advances the 10 s default                                       |
| `pypi/test/registry.test.ts`, retry and timeout                      | Untested: every test used `retries: 0`   | A 503 retried after 400 and 800 ms, and a request ceiling reached                                            |
| `core/test/bundle.test.ts`, interrupted mid-download                 | `setTimeout(100)`, guessing at readiness | The fake registry's `downloadGate` signals that a download is in flight                                      |

The bundle test needs no clock at all, only the signal: neither advancing time nor yielding to
the scheduler proves that asynchronous filesystem work has reached the download. Its run is
forked from one parent Effect, so a failed assertion interrupts it too.

Two rules hold in every converted test. A test awaits a signal before it advances the clock,
because `onRetry` and the fake client run before the sleep they precede is registered, and
`TestClock.adjust` does not wait for I/O. And Vitest's own timeout stays the watchdog: a missing
signal, or an advance one millisecond short, hangs the test until it fires. Each conversion was
checked that way, by advancing too little or by restoring `race` in place of `raceFirst`.

`scheduleFor` is also tested as a property: `it.effect.prop` generates policies from Schemas and
checks that each delay stays within its backoff and the cap. A generated input suits a pure
function with an invariant; a sequence of events in time is still better written out.

### Cost

The converted tests are longer: the notification test went from 16 to about 25 lines, because
it now checks each boundary. `it.effect` took away the `Effect.runPromise` wrapper and the
explicit `TestClock.layer()`. The bundle test fell from about 126 ms to about 30 ms; the retry
tests slept only a few milliseconds before, and show no measurable change. What the change buys
is determinism, and timeout tests that cover a ten-second ceiling without waiting for it.

### Host timing that stays live

`TestClock` replaces Effect's `Clock` and nothing else. The Undici dispatcher's connect ceiling,
and process exit after an unanswered connection, need a live test against a local fixture that
withholds the handshake, with an outside watchdog on process exit. Effect interruption alone does
not show that a socket closed, so request abort needs a live test against a local server too.
Neither has timing coverage yet.

`host/test/cli/renderer.test.ts` already drives frames and ETA through an injected `now` and
`tick`; the default `setInterval` and its `.unref()` would need a small Node test of its own.
`host/src/cli/run.ts` reads `Date.now` for summaries, and its tests assert only a nonnegative
elapsed value. `apps/web/test/archiver.test.ts` pauses 50 ms after an interrupt to show that a
reader does _not_ open a file; no signal can prove an absence, so that pause stays. The web
runner's two-second copy feedback belongs to DOM tests, which can use Vitest's fake timers. Host
fake timers stay off around Effect and Node networking, where two independent fake clocks would
hide what the live tests exist to show.
