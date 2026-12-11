# PyPI Support — Notes & Landing Plan

Companion to [pypi-spec.md](pypi-spec.md). This document says **what text lands where** in
`notes/`, what the code change touches, and in what order the work ships. Phase 2 is landing on
`next`.

The numbers below were checked against the notes on 2026-09-14: the highest entries are FR-23
(`requirements.md`), FR-W13, NFR-16, and decision row 22 (`decisions.md`). Re-read them before
folding, since both files are append-only and may grow in the meantime.

> **House rule for every line below.** `notes/` states decisions on their own terms. Where a
> decision has an alternative, the alternative is named with its concrete tradeoff, not as
> something another project got wrong.

---

## 0. Reconciliation against `main`

Checked on 2026-09-14 against `main` at `11346b5`. The design documents were first written against
an older tree; these are the differences that changed them.

### Still accurate

- `Command.make("packall", …)` hardcodes the name `--help` prints (`cli/src/command.ts:21`).
- `packall` is hardcoded in suggested commands (`cli/src/input/specs.ts:134,137`), the `--dry-run`
  echo (`cli/src/summary.ts:119,121`) and the web form's command (`apps/web/src/features/runner/command.ts:168`).
- `state.packuments` is keyed on the bare name (`core/src/resolve.ts:206,239`).
- `parseInputFile` checks lockfiles, then JSON, then a list (`core/src/input-file.ts:126-136`).
- FR-W7's "All 28 flags" matches the 28 descriptors.

### Stale or wrong in the first draft

| Claim                                                          | What the code says                                                                                                                                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Semver ordering lives in three places                          | Four: `resolve.ts:109` (`compareResolved`), `:168`, `:188-191` (`sortVersions`), `locked-resolve.ts:338-341`. Parsing in two more: `spec.ts:112,117`, `dependency-range.ts:63-73`          |
| Qualified keys leave every test green                          | Expectations assert bare keys: `resolve.test.ts:178-179,214-218`, `locked-resolve.test.ts:93`, `bundle.test.ts:536`. `PackageKey` and `packageKey` are exported (`index.ts:100,107`)       |
| `packageKey` builds the keys                                   | Most are inline: `download.ts:60`, `manifest.ts:74,77`, `bundle.ts:147,518,709-710,774`, and two spec dedupes (`spec.ts:165-175`, `cli/src/input/specs.ts:173-183`)                        |
| `Registry` keeps its interface                                 | `packument()` returns every version's dependencies (`registry.ts:49-55,81`), which PyPI cannot supply; `download(manifest)` (`:84`, `registry-npm/src/registry.ts:300`) must take one file |
| `#` in `requirements.txt` is fine                              | `stripComment` cuts at the first `#` (`input-file.ts:288`), losing `#sha256=` fragments on direct references                                                                               |
| The web runner already passes the invoked name                 | `PROGRAMS` is mapped at registration (`shell/commands.ts:173`), but `packallCommand` drops the name (`:287-290`) and the page runs `bundleCommand` (`lib/browser/index.ts:114`)            |
| The tsdown shebang banner keys on `chunk.name === "bin"`       | Gone. The shebang is the first line of `cli/src/bin.ts`, and tsdown writes `bin` and `exports` from `tsdown.config.ts:12,24`                                                               |
| `cli/package.json` `bin` gains an entry per name               | `bin` is generated on build; edit `exports.bin` in `tsdown.config.ts` instead                                                                                                              |
| "The available npm PEP 440 packages are thin and unmaintained" | `@renovatebot/pep440` 5.0.1 (2026-09-04): no dependencies, ~2.9 M weekly downloads                                                                                                         |
| Accepting `@` as a pin gives an unquoted form                  | `==` and `~=` already pass unquoted in bash and PowerShell                                                                                                                                 |
| Integrity "per dist"                                           | `verify` handles SRI and hex `sha1` only (`integrity.ts:109-143`); PyPI sends hex `sha256`                                                                                                 |
| `artifactPath` signature                                       | The draft gave two (`(layout, pkg, dist, mode)` and `(layout, pkg, dist)`); the spec now has the second, with `core` adding mixed-run nesting                                              |

### Missing from the first code change map

- All of `packages/registry-npm`: the tarball URL (`registry.ts:125`), `download` (`:300`), packument
  decoding.
- Staging paths from `packagePath(name, version)`: `download.ts:94`, `bundle.ts:478,575`.
- Single-registry assumptions: preflight (`bundle.ts:212-219`), `registryInfo` (`bundle.ts:324-327`),
  `locked-resolve.ts:328`, and `cli/src/run.ts:15,89`, where the npm layer is built.
- `--json` reading `manifest.dist` (`summary.ts:289-292`).
- `.fallowrc.json`: the `cli-node` zone names `packages/cli/src/bin.ts` by path; `cli`, `cli-node` and
  `web` rules need `registry-pypi`.
- `apps/web/scripts/api-reference.mjs`: `packageDirs` (`:40`) and `subpathDescriptions` (`:47`).
- `core/test/fake-registry.ts:102` builds `dist`.
- The docs and web form render aliases with one dash (`apps/web/src/features/docs/flags.tsx:47`,
  `features/runner/controls.tsx:297`), so a long alias such as `--specs-file` needs a change there;
  Effect's parser already prints multi-character aliases as `--name`.

### Tooling that changed after the first draft

- Knip and Fallow run as advisory CI jobs. `pypi` needs Fallow zones.
- Declarations come from tsdown again; `tsconfig.build.json` is gone, and each package resolves
  source through the `@packall/dev.src` condition.
- `pnpm cli` runs from the directory it was typed in (`scripts/cli.mjs`).

---

## 1. New functional requirements

| #         | Title                                                                           | Status mark on landing | Spec § |
| --------- | ------------------------------------------------------------------------------- | ---------------------- | ------ |
| **FR-24** | An ecosystem is chosen by prefix, `--ecosystem` or a fixed command              | ○ → ✅                 | 1      |
| **FR-25** | PyPI is spoken over the Simple API, JSON or HTML                                | ○ → ✅                 | 0      |
| **FR-26** | One version may publish many artifacts                                          | ○ → ✅                 | 10     |
| **FR-27** | Environment targeting: three shared axes, `--python`, wheel-tag `--platform`    | ○ → ✅                 | 2      |
| **FR-28** | The size threshold: asked, warned, or a stated limit                            | ○ → ✅                 | 3      |
| **FR-29** | Python input files: every lock read, vendor manifest dialects named             | ○ → ⚠️                 | 6      |
| **FR-30** | PyPI output layouts, including a PEP 503 `simple/` index                        | ○ → ✅                 | 7      |
| **FR-31** | Wheel filenames are never rewritten                                             | ○ → ✅                 | 7      |
| **FR-32** | sdists are included with a stated limit, not a promise                          | ○ → ⚠️                 | 8      |
| **FR-33** | `pip.conf`, `.netrc` and index-URL discovery                                    | ○ → ⚠️                 | 9      |
| **FR-34** | `packall` runs may hold more than one ecosystem, and output nests exactly then  | ○ → ✅                 | 1, 7   |
| **FR-35** | Package identity carries its ecosystem; printing shows it only off the default  | ○ → ✅                 | 1, 7   |
| **FR-36** | Spec files are packall's own input, and specs resolve independently of `--file` | ○ → ✅                 | 6      |
| **FR-37** | Registries are listed per ecosystem; a second is asked only when told           | ○ → ✅                 | 9      |

FR-29 lands ⚠️ because `setup.py` is refused and the poetry and Pipfile manifest dialects are named
rather than read. FR-32 lands ⚠️ because build requirements warn rather than bundle. FR-33 lands ⚠️
because an extra index is a fallback candidate (FR-37), not a second source of versions as it is
for pip.

### Drafting notes for the ones that need an argument

`requirements.md`'s house style is _state the requirement, then the failure mode that decides it_.

**FR-24** separates the three commands from the grammar: `packall` mixes, `npmb` and `pypib` do not
and accept no `--ecosystem`. It states that bare means the default for specs **and** files, that
content never switches the ecosystem, and that npm's only special position is being the default.

**FR-25** carries the subprocess alternative and what it would close (FR-W2, FR-W3, NFR-2, the
terminal path without Python), and the index-format table: HTML is in v1 because an index in use
serves only HTML.

**FR-28** carries the measured numbers — `numpy` 833 MB against 16.7 MB for one target, and npm's
`next` at 262 MB — and the three-row table. It states why a passed value is a limit that `--yes`
does not override, and why the question is not gated behind `--interactive`.

**FR-31** is written as the _counterpart_ to FR-22/FR-23, not an exception: both answer "is the
file's name read on the way back in?"

**FR-32** says plainly what an sdist in a bundle does **not** promise: its PEP 517 build backend is
itself a download.

**FR-34** states the nesting condition ("more than one ecosystem in the run"), that the default
nests too, and why: every ecosystem id and `simple` are published npm packages.

**FR-35** is written at its real weight. Routing is not the risk; the shared collections are, and a
same-name, same-version collision was measured once in six names (`requests`, at four old versions).
It states the print rule and that the API exposes ecosystem, name, version and raw spec as fields.

**FR-36** states that a spec file follows the spec rules line by line, that `--file` no longer reads
spec lists, and the merge: a lockfile pins the file's graph only, and the two graphs dedupe by key.

**FR-37** states the candidate order and that a bare `--registry` replaces only the default. It
carries the failure that decides the fallback default: a private name missing from its registry is
asked of a public one. So fallback is opt-in, moves on "not found" alone, and never merges
versions.

---

## 2. Amendments to existing requirements

| Requirement                                  | Amendment                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **FR-1** _(multiple specs)_                  | Specs may name an ecosystem: `npm:react@19`, `pypi:requests==2.31.0`                                                                                                                                                                                                                                         |
| **FR-2** _(range expansion)_                 | A bare PyPI name never expands. Every selected version counts toward FR-28. The request cost per version goes in _Known gaps_                                                                                                                                                                                |
| **FR-6** _(`--file` shapes)_                 | Two shapes plus the ecosystem's formats; spec lists move to FR-36. Structured files stay content-detected; a text file is the default ecosystem's text format whatever its name, and npm has none                                                                                                            |
| **FR-7** _(lockfiles)_                       | Add `pylock.toml`, `uv.lock`, `pdm.lock`, `poetry.lock`, `Pipfile.lock` as **read**. `--lockfile` gains `uv`, `pylock`, `poetry`, `pdm`, `pipenv`; `detect` covers `pyproject.toml` with the same walk-up and refusal. `Pipfile` and the poetry dialect join the named set                                   |
| **FR-8** _(registry-agnostic)_               | `--registry` is a list (FR-37), and `--rewrite-tarball-host` fetches from the registry that answered for the package                                                                                                                                                                                         |
| **FR-10** _(manifest)_                       | `MANIFEST_VERSION` → 2 for every bundle: one entry per package with `files[]`, `registries` keyed by ecosystem, `options.python` and `options.platformThreshold`                                                                                                                                             |
| **FR-11** _(four layouts)_                   | Each layout's PyPI meaning, and mixed-run nesting. `per-spec` is unavailable for an edgeless lock                                                                                                                                                                                                            |
| **FR-12** _(registry layout)_                | The tree is whatever the target imports without translation: the registry tree for npm, a `simple/` tree for PyPI                                                                                                                                                                                            |
| **FR-13** _(every platform by default)_      | The default extends to interpreters; the cost is guarded by FR-28. `--platform` is the one targeting axis every ecosystem shares                                                                                                                                                                             |
| **FR-14** _(`.npmrc`, per-scope registries)_ | `--registry` no longer outranks a `@scope:registry` line. A scoped or catch-all `--registry` does (FR-37)                                                                                                                                                                                                    |
| **FR-15** _(overwrite policy)_               | Check the wording does not assume one file per `name@version`                                                                                                                                                                                                                                                |
| **FR-16** _(the tool asks)_                  | Four questions. The size question applies to every ecosystem and is not gated behind `--interactive`                                                                                                                                                                                                         |
| **FR-17** _(`--dry-run`)_                    | The echo uses the typed program name and, when that is not `packall`, adds the `packall` equivalent. `--spec-file` echoes as its path                                                                                                                                                                        |
| **FR-20** _(unfetchable edges)_              | PEP 508 direct references, `-e` editable installs, and sdists with no static metadata                                                                                                                                                                                                                        |
| **FR-21** _(root dedup)_                     | By ecosystem, name and version. Specs and the file's graph dedupe after resolution (FR-36)                                                                                                                                                                                                                   |
| **FR-22 / FR-23** _(archive and flat names)_ | `per-spec` names are the root as printed, `:` mapped to `+`. Cross-reference FR-31                                                                                                                                                                                                                           |
| **FR-W5** _(the URL is the command)_         | `ecosystem`, `spec-file`, `python`, `platform-threshold`, `no-sdist` join the allow-list; `spec-file` travels as a path with the file caveat. `--spec` is withheld, as `?spec=` already carries specs. `registry-fallback` is withheld with `--registry`, because a link cannot carry the list it applies to |
| **FR-W6** _(attached files)_                 | Add the Python input files, `pip.conf` and `.netrc`                                                                                                                                                                                                                                                          |
| **FR-W7** _(generated controls)_             | 30 flags after #2 adds `--ecosystem` and `--spec`; the `--spec` row focuses the packages input. Ecosystem-scoped flags are soft-disabled and keep their value. Long aliases render with two dashes                                                                                                           |
| **NFR-1** _(registry-agnosticism)_           | **The largest amendment.** `core` names no ecosystem. `Registry` for the network, `Ecosystem` for every rule two ecosystems answer differently, one router selecting by data. Ecosystems never know a run is mixed; `core` owns everything that exists because it is                                         |
| **NFR-3** _(one implementation)_             | No adapter-specific defaults. The browser differs only in what it can be asked and what it can hold                                                                                                                                                                                                          |
| **NFR-5** _(files never leave the tab)_      | Telemetry allow-list gains its `pypi.org` twin; `pip.conf` and `.netrc` join the `Redacted` set                                                                                                                                                                                                              |
| **NFR-9** _(downloaded once)_                | Per file, not per `name@version`                                                                                                                                                                                                                                                                             |
| **NFR-10** _(tolerant decoding)_             | The Simple API (both formats) and Python lockfiles are untrusted boundaries                                                                                                                                                                                                                                  |
| **NFR-12** _(Windows first-class)_           | `%APPDATA%\pip\pip.ini` discovery; one entry file per command because Windows shims hide the invoked name                                                                                                                                                                                                    |
| **NFR-13** _(browser memory ceiling)_        | Checked at resolution time; refuse before downloading, naming the narrowing that fits                                                                                                                                                                                                                        |
| **NFR-15** _(bundle budgets)_                | `smol-toml`, `@renovatebot/pep440` and the ZIP reader join the client graph. Re-measure                                                                                                                                                                                                                      |

---

## 3. `decisions.md` — new table rows

Continuing from row 22.

| #   | Decision                                                                                                                        | The alternative not taken                                                                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 23  | **Simple API, never a subprocess**                                                                                              | Invoking `pip` or `uv`: a fraction of the work, and it takes `/run` down with it (FR-W2, FR-W3, NFR-2)                                                                                                                                                               |
| 24  | **Simple API JSON first, HTML as fallback, in v1**                                                                              | JSON only, which leaves out indexes that serve only HTML                                                                                                                                                                                                             |
| 25  | **`--ecosystem`, alias `-e`; ids name the registry**                                                                            | `--manager`, which promises a package-manager subprocess; tool names such as `pip`, which the command names would inherit                                                                                                                                            |
| 26  | **Ecosystem named by a `<id>:` prefix on the spec**                                                                             | A key-value flag (`react@19.x=npm`): `=` is load-bearing inside PEP 440                                                                                                                                                                                              |
| 27  | **`packall` mixes; `npmb` and `pypib` are fixed and take no `--ecosystem`**                                                     | Fixed commands that only state a default and still accept other prefixes, which gives two ways to run a mixed bundle                                                                                                                                                 |
| 28  | **Bare means the default, for specs and files; content never switches the ecosystem**                                           | Letting unambiguous file content decide under bare `packall`, which makes a file's contents change what an unchanged command bundles                                                                                                                                 |
| 29  | **A prefix prints only off the default; each ecosystem formats name and version**                                               | Prefixing everything (noise in every single-ecosystem run), or only what the user typed (ambiguous transitive packages)                                                                                                                                              |
| 30  | **Printed commands use the typed name; `--dry-run` adds the `packall` equivalent**                                              | Always printing `packall -e <id>`, which shows `pypib` users a command with a flag `pypib` rejects                                                                                                                                                                   |
| 31  | **PEP 508 only; no `@` pin for PyPI**                                                                                           | An `@` synonym for `==`, which saves no quoting and overlaps PEP 508 direct references                                                                                                                                                                               |
| 32  | **`--python` as its own flag, defaulting from the input, then every published interpreter**                                     | `--ecosystem pypi=3.12`, which overloads a selector; defaulting to the newest interpreter, which silently under-bundles for older targets                                                                                                                            |
| 33  | **Resolution per interpreter; each edge's best match plus the version satisfying every edge**                                   | One version per name across the bundle, which reports conflicts that each environment alone would not have                                                                                                                                                           |
| 34  | **`@renovatebot/pep440`** _(for now)_                                                                                           | Vendoring a copy, which stops receiving fixes; writing one, which the library's size suggests is larger than it looks. Item 13 keeps it for reading and ordering versions, and matches specifiers in `packages/pypi/src/versions.ts`                                 |
| 35  | **The size threshold for every ecosystem: omitted asks or warns, passed is a limit `--yes` keeps**                              | PyPI only, which leaves npm's 262 MB+ closures unguarded; refusing whenever nothing can be asked, which breaks working CI                                                                                                                                            |
| 36  | **Sizes an index omits are learned by ranged `GET` on platform-variant files**                                                  | Skipping the guard without sizes, which disables it on the indexes where a bundle's size is hardest to check afterwards                                                                                                                                              |
| 37  | **One `--file`; spec lists move to a repeatable `--spec-file`**                                                                 | A repeatable `--file`, whose `--lockfile` and `--prod` would have no single target; name-based spec lists (`specs.txt`)                                                                                                                                              |
| 38  | **Specs resolve independently of `--file`; the graphs merge and dedupe by key**                                                 | Refusing specs beside a lockfile, which blocks bundling a project plus one extra package                                                                                                                                                                             |
| 39  | **Structured files by content; text files follow the default ecosystem, any name**                                              | Recognising `requirements.txt` by name, which makes renamed files fail                                                                                                                                                                                               |
| 40  | **`--lockfile detect` refuses several Python locks, as it does for npm**                                                        | A fixed priority order, which silently picks one of two locks that may disagree                                                                                                                                                                                      |
| 41  | **`Pipfile` is always an error naming `Pipfile.lock`**                                                                          | Detecting the lock beside it, which makes an unreadable file work only when something else is present                                                                                                                                                                |
| 42  | **Every Python lock is read; only vendor manifest dialects are named**                                                          | Reading only `pylock.toml`. A lock is a schema reader, and `locked-resolve` already fetches the metadata a lock omits                                                                                                                                                |
| 43  | **`setup.py` refused**                                                                                                          | Regex or AST scraping, which silently under-bundles                                                                                                                                                                                                                  |
| 44  | **Wheel filenames verbatim**                                                                                                    | `flatName`, for consistency with FR-22; pip will not install the result                                                                                                                                                                                              |
| 45  | **Internal keys always carry the ecosystem; the API exposes the parts as fields**                                               | Leaving npm keys unprefixed, which gives one ecosystem a special form in `core`                                                                                                                                                                                      |
| 46  | **No `--ecosystem-layout`; output nests exactly when a run holds more than one ecosystem, default included**                    | A three-mode flag whose `prefix` mode differs from nesting in one layout only; leaving the default at the root, where npm's `pypi` and `simple` packages collide                                                                                                     |
| 47  | **Ecosystems never know a run is mixed**                                                                                        | Passing a mixed-run mode into each ecosystem, which makes every new ecosystem re-implement nesting and prefixing                                                                                                                                                     |
| 48  | **One router service; backends selected by data**                                                                               | `provideService` per package; the backends hold transports and caches that must outlive a node of the walk                                                                                                                                                           |
| 49  | **The seam grows with its first real use: Phase 1 moves the rules npm already has, and PyPI's implementation shapes the rest**  | Designing PyPI's methods npm-only, which fixes guesses the PyPI backend then has to break; leaving npm's rules in `core` until PyPI needs each one, which lands PyPI code beside them first                                                                          |
| 50  | **A flag, not subcommands**                                                                                                     | `Command.withSubcommands`: a subcommand asserts one ecosystem per run, and turns `descriptors.ts` into a tree the parser, web form and docs all follow                                                                                                               |
| 51  | **Three targeting axes shared across ecosystems**                                                                               | A flag set per ecosystem. Record the discriminator: add a flag only for a true cross product                                                                                                                                                                         |
| 52  | **Manifest v2 for every bundle, one entry per package with `files[]`**                                                          | Additive v1 fields with `null` paths, which old readers misread silently; one entry per file, which repeats identity and reasons per wheel                                                                                                                           |
| 53  | **`--json` only gains fields; `bundleCommand` stays**                                                                           | Reshaping them, which breaks scripts and embedders for no design need                                                                                                                                                                                                |
| 54  | **`@packall/cli` supports Node `^22.22.2 \|\| ^24.15 \|\| >=26`**                                                               | Keeping `>=20.11`, a range nothing tests and a dependency rejects                                                                                                                                                                                                    |
| 55  | **The ecosystems work ships in one `latest` release after Phase 5, with PyPI experimental**                                     | `beta` prereleases from `next` after Phase 3, which keep a second release line and its sync order going for months; releasing npm's changes first with PyPI gated, which makes npm users take one breaking release before PyPI is usable and another for manifest v2 |
| 56  | **`core` names no ecosystem; a rule two ecosystems answer differently is a method on the seam**                                 | A branch per ecosystem inside `core`, such as wheel tags beside `os`/`cpu` in `platform.ts`, which makes every new ecosystem a change to `core`                                                                                                                      |
| 57  | **`core` walks the graph; the ecosystem answers at each node**                                                                  | Each ecosystem resolving its own roots, which turns one walk into one per ecosystem before any ecosystem needs a different algorithm                                                                                                                                 |
| 58  | **Edges and manifests carry opaque metadata, typed by parameters of `Ecosystem`; an edge also carries its printed label**       | Named fields per ecosystem on the manifest (`peerDependencies`, `os`, markers), which `core` then has to know; an assertion in each ecosystem, which the parameters make unnecessary                                                                                 |
| 59  | **A flag one ecosystem owns is that ecosystem's option; `--platform` is read once and handed to each**                          | Fields on `core`'s options (`python` and `sdist` beside `optional` and `peer`), which grow with every ecosystem                                                                                                                                                      |
| 60  | **Commands are built from ecosystem plugins**                                                                                   | An enum of ids and per-ecosystem imports in the CLI, which makes a new ecosystem a change to the factory, the help and the web form                                                                                                                                  |
| 61  | **`--registry` lists registries per ecosystem, most specific first; a bare value replaces only the default**                    | One `--registry` that overrides every source, which cannot send one scope elsewhere and drops the `.npmrc` scopes a mirror does not carry                                                                                                                            |
| 62  | **Registry fallback is `--registry-fallback`: off by default, on "not found" only, never merging versions**                     | Falling back whenever two registries are given, which asks a public registry for a private name that is missing; choosing the best version across registries, which lets a public version outrank a private one                                                      |
| 63  | **An unfinished ecosystem ships behind `--experimental <name>`; a command that is only that ecosystem prints a notice instead** | A notice alone, which a user learns to ignore before a bundle that looks complete reaches the restricted network; leaving the ecosystem out of the release, which leaves nothing to try before it graduates                                                          |
| 64  | **`--experimental` knows only what is experimental now, and warns on any other name**                                           | Failing on an unknown name, which breaks a script on the day its feature graduates; keeping graduated names in the list, which needs a cleanup in every release. `--experimental-strict` makes the warning an error                                                  |

### Prose sections to add below the table

- **"The second seam"** — why `Registry` was not enough, what `Ecosystem` owns, why `core` names
  no ecosystem, why ecosystems do not know about each other, and why the interface grew with its
  first real use. Pairs with NFR-1.
- **"A registry list, and why fallback is opt-in"** — the candidate order, the missing private
  name, and the two rules that hold when fallback is on.
- **"`=` could not have been the separator"** — short.
- **"The size threshold"** — the measurements, the three-row table, and why a passed value is a limit.
- **"Resolving for many environments"** — the closed-world argument: extra versions do not stop
  pip and missing ones do, the `1.26.19` example, and why resolution runs per interpreter.
- **"A flag rather than subcommands"** — the per-ecosystem-flag argument at its strongest first,
  then the three axes, then the soft-disable rule.
- **"Three targeting axes"** — the table and the Netty / LWJGL / RocksDB vocabularies.
- **"Locks are read; manifest dialects are named"** — and that the earlier "only `uv.lock` is a
  download manifest" premise was irrelevant to this codebase.

---

## 4. `traps.md` — new entries

### Under `## The engine`

- **A wheel's filename is parsed by pip, so it cannot be renamed.** Directly after _"Flattening a
  scope produced the same silent bug twice"_, referencing it: the same question, opposite answers.
- **The same name@version exists on more than one registry.** `requests` on npm and PyPI shares
  0.2.0, 0.2.1, 0.2.2 and 0.3.0. The risk is the merged collections, not routing.
- **An sdist in a bundle is not an offline install.**
- **PEP 503 normalisation and wheel-filename escaping are two different transforms.**
- **Every ecosystem id is already a published npm package.** `npm`, `pypi`, `maven`, `nuget`, `apk`
  and `simple`; why the default nests too.
- **A lockfile without dependency edges cannot drive `per-spec`.**

### Under `## The CLI's own output` (or a new `## Input files`)

- **`Pipfile.lock` is JSON, and would reach the package.json reader.**
- **A `#` in a requirements line is not always a comment.** pip's rule is line start or after
  whitespace; `#sha256=` fragments on direct references survive it.
- **`=` cannot separate a spec from its ecosystem.**

### Under `## Networking and timeouts`

- **PyPI's per-version JSON endpoint is not part of the Simple API.**
- **The Simple API's HTML form carries no file sizes.** `size` is JSON-only (PEP 700), so a size
  guard needs ranged requests on HTML indexes.
- In the CORS entry: `pypi.org` and `files.pythonhosted.org` send `*`, and `files.pythonhosted.org`
  permits `Range` and exposes `Content-Range`. Neither permits `User-Agent`. A suffix range longer
  than the file gets 416 with no CORS headers, which a page sees as a failed fetch.
- **A registry that is down must not fall through.** Only "not found" moves to the next registry.
  Treating a timeout or a 401 the same way sends a private name to a public registry on the day
  the private one is unreachable.

### Under `## Toolchain`

- **`process.argv[1]` does not name the command that was invoked.** Windows shims run the shared
  file, so a detection built on it passes on Unix and fails on NFR-12's first-class platform.
- **The seam's members must stay methods.** An implementation with its own metadata types is
  assignable to the router's `Ecosystem` only because method parameters compare bivariantly.
  Rewritten as function-typed properties, every implementation stops compiling at once.

---

## 5. `documentation.md` and the site

### Generator

`apps/web/scripts/api-reference.mjs` lists packages in `packageDirs`. `@packall/pypi` needs an
entry there, and `@packall/pypi/node` and `@packall/pypi/command` each a `subpathDescriptions`
entry. Executables listed in `bin` get no page.

### Pages

| Page                                | Change                                                                                                                                                                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getting-started.mdx`               | A PyPI first run with `pypib`. npm stays the opening example                                                                                                                                                                    |
| **`guides/ecosystems.mdx`** _(new)_ | The three commands, the prefix grammar, bare means the default, mixed runs and nesting, what prints                                                                                                                             |
| `guides/from-a-file.mdx`            | `--spec-file`; `--file` per ecosystem; the Python files; `--lockfile` for Python; the export commands for named files                                                                                                           |
| `guides/versions-and-platforms.mdx` | `--python` and its default, wheel tags, the size threshold and its table, `--all-versions` on PyPI                                                                                                                              |
| `guides/importing.mdx`              | `--find-links` and `--index-url file://`; a mixed bundle's tree                                                                                                                                                                 |
| `guides/private-registries.mdx`     | `--registry` with a scope and a catch-all, what a bare value now replaces, `--registry-fallback` and what it can reach; `pip.conf`, `.netrc`, `UV_DEFAULT_INDEX`; JSON and HTML indexes; an extra index as a fallback candidate |
| `guides/ci.mdx`                     | `--platform-threshold N` as a limit, and what `--yes` does                                                                                                                                                                      |
| `reference/cli.mdx`                 | **No edit**: `<Flags>` renders from `descriptors.ts`                                                                                                                                                                            |
| `reference/json.mdx`                | Manifest v2; the `--json` additions                                                                                                                                                                                             |
| `troubleshooting.mdx`               | The conflict message, the size refusal, "my sdist did not install offline", "packall will not read my Pipfile"; no version on the first registry that knows a name; a registry entry that is never asked                        |

`guides/meta.json` puts ecosystems near the front.

### Sites that say "two names for the same tool"

`grep -rn 'npmb'` finds them: the docs landing page and both READMEs, the browser terminal's
opening banner, and the nothing-to-bundle error, which becomes command-specific.

### After the release

Two announcements go on the blog, a route the site does not have yet: the ecosystems release, with
PyPI experimental, and later PyPI graduating. The first links a migration guide from 0.5 in the
docs. YL-106 tracks the posts.

Every PyPI page and the API reference of `@packall/pypi` carry an "Experimental" badge until PyPI
graduates.

---

## 6. Code change map

| Path                                             | Change                                                                                                                                                                                                                                                |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/src/registry.ts`                           | `dist` → `dists`; `PackageDist` gains `filename`, `tags`, hashes; `download` takes a dist; `PackageManifest` carries `edges` and ecosystem metadata in place of npm's dependency and platform fields (item 6d); per-file metadata operation (Phase 2) |
| `core/src/spec.ts`                               | `PackageSpec.ecosystem`; the prefix split; npm parsing moves to the npm ecosystem; dedupe by ecosystem                                                                                                                                                |
| `core/src/resolve.ts`                            | Qualified keys; `ResolvedPackage.ecosystem`; packument memo keyed by ecosystem; version selection, order and edges asked of the ecosystem, and `semver` leaves (item 6d); per-file metadata memo; per-environment walks; conflict rule                |
| `core/src/locked-resolve.ts`                     | Qualified keys; version sort from the ecosystem; edgeless-lock fallback                                                                                                                                                                               |
| `core/src/download.ts`, `integrity.ts`           | Per dist, every one of a package's (item 6h); staging paths by filename; hex `sha256`                                                                                                                                                                 |
| `core/src/bundle.ts`                             | Merged file and spec graphs; staging paths; per-file hard links (item 6h); mixed-run nesting; per-spec printed names; preflight per backend                                                                                                           |
| `core/src/layout.ts`                             | Paths from the ecosystem (item 6e); `core` nesting; `IMPORT.md` from sections                                                                                                                                                                         |
| `core/src/manifest.ts`                           | v2                                                                                                                                                                                                                                                    |
| `core/src/options.ts`                            | `platformThreshold`; dependency scope leaves for npm's options (item 6d). `python` and `sdist` are PyPI's options and never land here                                                                                                                 |
| `core/src/platform.ts`                           | Keeps the parser for the shared `--platform` vocabulary; `os`/`cpu`/`libc` matching moves to `npm` (item 6d); wheel-tag matching lands in `pypi`                                                                                                      |
| `core/src/input-file.ts`                         | Spec lists leave (item 5); the `package.json` and lockfile branches move into the npm ecosystem (item 6b); `Pipfile.lock` ordering belongs to PyPI's reader                                                                                           |
| `core/src/lockfile/`                             | The readers and `names.ts` move into the npm ecosystem (item 6b); the `LockedTree` types and `lockedKey` stay; Python readers land in `pypi`                                                                                                          |
| `core/src/dependency-range.ts`                   | Moves into the npm ecosystem with the resolver's use of it (item 6d)                                                                                                                                                                                  |
| `core/src/ecosystem/`                            | The seam, the router and the prefix split. Implementations live in the ecosystem packages                                                                                                                                                             |
| `npm/src/registry.ts`, `packument.ts`            | `dists`; `download(dist)`; the candidate list for a package (item 6g)                                                                                                                                                                                 |
| `npm/src/`                                       | The npm `Ecosystem`: file and lockfile readers (item 6b); version rules, edges, platform matching and options (item 6d); artifact paths and the import-guide section (item 6e)                                                                        |
| **`packages/pypi/`** _(new)_                     | Simple API JSON and HTML, PEP 658 sidecar, ranged ZIP read, size probe, `pip.conf`/`.netrc` under `/node`                                                                                                                                             |
| `cli-core/src/descriptors.ts`, `flags.ts`        | `ecosystem`, `spec`, `specFile` (+ long alias), `python`, `platformThreshold`, `sdist`; `FlagDescriptor.ecosystem`; `aliases`; a repeatable `registry` and `registryFallback` (item 6g); ecosystem-owned descriptors come from the plugins (item 6f)  |
| `cli-core/src/command.ts`, `cli/src/index.ts`    | The command factory, built from ecosystem plugins (item 6f); `bundleCommand` kept                                                                                                                                                                     |
| **`*/src/node/bins/*.ts`** _(moved and new)_     | One entry per command, each with a shebang; `src/bin.ts` moves here; each in the package that owns its command (item 6k)                                                                                                                              |
| `cli/tsdown.config.ts`                           | `entry` keyed `bin/*` (builds `dist/bin/<command>.js`); `exports.bin`; `./bin` kept as an alias to `bin/packall`; target `node22`                                                                                                                     |
| `cli/package.json`                               | `engines`; `bin`/`exports` regenerate                                                                                                                                                                                                                 |
| `cli-core/src/run.ts`                            | The router; backends built per referenced ecosystem                                                                                                                                                                                                   |
| `cli-core/src/input/specs.ts`                    | `--spec-file`; independent specs; `specsWithLockfileError` removed; per-command messages                                                                                                                                                              |
| `cli-core/src/input/lockfile.ts`                 | Python detection and values                                                                                                                                                                                                                           |
| `cli-core/src/summary.ts`                        | Print rule; program name; double echo; `--json` additions                                                                                                                                                                                             |
| `cli-core/src/prompts/platforms.ts`              | The byte-cost question and the limit; the platforms present come from each ecosystem                                                                                                                                                                  |
| `apps/web/src/features/runner/shell/commands.ts` | `PROGRAMS` gains `pypib`; the name reaches the command                                                                                                                                                                                                |
| `apps/web/src/lib/browser/index.ts`              | Runs the named command; PyPI layers                                                                                                                                                                                                                   |
| `apps/web/src/features/runner/*`                 | Share-link allow-list, soft-disable by ecosystem, long aliases, attachments                                                                                                                                                                           |
| `apps/web/scripts/api-reference.mjs`             | `packageDirs`, `subpathDescriptions`                                                                                                                                                                                                                  |
| `.fallowrc.json`                                 | `pypi` zones and rules, as `npm` has; the `cli-node` zone drops the `bin.ts` path                                                                                                                                                                     |
| `.changeset/config.json`                         | `@packall/pypi` joins `fixed`                                                                                                                                                                                                                         |
| `.gitlab-ci.yml`                                 | `release` also on `next`                                                                                                                                                                                                                              |

---

## 7. Landing order

**Two npm-only phases of groundwork, then a vertical slice, then breadth.** Every MR targets `next`.

A change in Phase 1 is one of two kinds, and each sub-issue says which:

- **Refactor** — no test expectation moves. If one does, the change is wrong. The conformance
  suite's recordings follow the table below.
- **Behaviour change** — the sub-issue lists exactly which expectations move, and why.

**For the conformance suite, which rule applies depends on which recording differs.** Each case
in `cli/e2e` records four things:

| Recorded                                                      | Rule                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tree`: every file written, `bundle-manifest.json` included   | **Frozen.** A difference means the change is wrong, unless the item exists to change it                                                                                                                                                                                                                                                                                                          |
| `requests`: every URL fetched, and how often                  | **Approved.** The merge request lists each difference and explains it, and it lands when approved. A change in which URLs are fetched, as opposed to how often, is read as a possible degradation and is the difference to explain first. Fewer requests are not assumed better. A skipped fetch that reused the wrong package is a defect, and an unchanged `tree` shows no package was swapped |
| `stdout` and `stderr`: the `--json` summary, the text, echoes | **Approved,** case by case, on the same terms                                                                                                                                                                                                                                                                                                                                                    |

This is the refactor rule applied to the suite, and it holds for a behaviour change too. A
refactor never moves `tree`. A difference in the other recordings is not wrong by default and is
not accepted by default. `CONTRIBUTING.md` § "When a change is meant to move the output" still
says how a case is adapted and what the suite must keep failing on. It also lists request counts
among the facts compared as strictly as before, and item 6c amends that line to this rule, so the
rule has an owner once this plan is folded away.

Speed has no benchmark yet. A merge request that changes the walk or the seam times one large
closure before and after, and reports both numbers.

### Phase 0 — decisions

Rows 1 to 17 settled 2026-09-14, rows 18 to 23 on 2026-10-03, and rows 24 to 26 on 2026-10-25;
see the spec's table.

### Phase 1 — npm-only groundwork

| #   | Lands                                                                                                                                                           | Kind                              |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| 1   | `dists` with npm returning one; `download(dist)`; staging paths by filename                                                                                     | refactor (breaking API)           |
| 2   | Router + npm `Ecosystem` (`id`, `parseSpec`); prefix grammar; `PackageSpec.ecosystem`; `-e npm`; `--spec`                                                       | behaviour: additive flags         |
| 3   | Qualified internal keys; `ResolvedPackage.ecosystem`; the print rule                                                                                            | behaviour: key expectations move  |
| 4   | Command factory; entry files under `cli/src/node/bins/`, published as `/bin/<command>`; `npmb` without `-e`; program names; double echo; web passes the name    | behaviour: `npmb` output          |
| 5   | `--spec-file`; `--file` stops reading spec lists                                                                                                                | behaviour (breaking)              |
| 6   | Specs independent of `--file` and its lockfile                                                                                                                  | behaviour: the refusal's tests go |
| 6b  | The default ecosystem reads `--file`: the reader goes on the seam, and npm's `package.json` and lockfile readers move from `core` to `registry-npm`             | refactor (breaking API)           |
| 6c  | Conformance cases the next items rely on: `peer` and `dev` reasons, more than one registry, hard-linked files. `CONTRIBUTING.md` takes the recording rule above | tests and `CONTRIBUTING.md`       |
| 6d  | npm's resolution rules leave `core`: version selection and order, edges with labels and metadata, platform matching, dependency scope as npm's options          | refactor (breaking API)           |
| 6e  | npm's output rules leave `core`: artifact paths, archive names, the import-guide section, dist hashes in a neutral form                                         | refactor (breaking API)           |
| 6f  | Commands are built from ecosystem plugins; the CLI's own enum of ids goes                                                                                       | refactor (breaking API)           |
| 6g  | `--registry` per ecosystem, with scope and catch-all; `--registry-fallback`                                                                                     | behaviour (breaking)              |
| 6h  | `core` downloads, stages and lays out every dist a package has, where it read the first. npm still returns one                                                  | refactor (breaking API)           |
| 6i  | The flags and help text only npm reads leave the command factory for npm's plugin; the transport types get a neutral home                                       | refactor (breaking API)           |
| 6j  | Resolution and download progress preserve ecosystem identity and use the ecosystem's package formatter                                                          | refactor (breaking API)           |
| 6k  | Ecosystem packages own their commands: `cli-core` holds what every command shares, `registry-npm` becomes `npm` and takes npm's plugin and `npmb`               | refactor (breaking packaging)     |
| 6l  | Each pending changeset describes its change from the last stable release once, in the package that ships it                                                     | changesets only                   |
| 7   | Node engines and tsdown target                                                                                                                                  | behaviour (breaking)              |

**Item 6b hands `--file` to npm before a second ecosystem exists.** While `core` reads any JSON
object as a `package.json`, `pypib --file package.json` would hand npm names to PyPI. Moving the
readers is npm-only work with no change in behaviour, so it belongs here. Item 10 then has PyPI
refuse the flag, and items 17 and 18 replace that refusal with the Python readers.

**Items 6c to 6h empty `core` of npm before PyPI arrives.** Item 6b leaves `dependency-range.ts`
where the resolver still calls it, and item 6d moves it. `lockedKey` stays in `core` with the
`LockedTree` types. After item 6e `core` imports no `semver` and names no npm field, file or path,
so Phase 2 adds PyPI as a package, with no conditional in `core`.

**Item 6h removes npm's assumption of one file per version.** Item 1 made `dists` a list and
left every reader on its first entry: `download.ts`, `manifest.ts`, four places in `bundle.ts` and
`cli/src/summary.ts`. Item 6h loops over the list in each. npm returns one dist, so no conformance
case should move. Four things are settled for it:

- **`core` takes every dist it is handed.** The ecosystem narrows the list before `core` sees it,
  which is where item 16 puts wheel-tag matching.
- **Progress counts packages.** A package may report its own progress per file inside that count.
- **A package is unverified when any of its files is,** reported with how many of its files that
  is, as `(x/total)`.
- **The manifest and `--json` change narrowly and break nothing.** A package with one file keeps
  the entry it has today, byte for byte. Item 20 still owns `files[]` and manifest v2.

**Until item 20 gives a package `files[]`, one with several files is recorded as follows.** Item
6h decided it. No npm package has several, so item 10 is the first to depend on it.

- **The manifest has one entry for each file.** A v1 entry already describes one file: its `path`,
  `tarball`, `bytes` and the checksums its ecosystem writes. The entries of a package repeat its
  `name`, `version` and `reasons`. `totals.packages` and a root's `packageCount` still count
  packages, so they can be lower than the number of entries. Every file is listed, a v1 reader
  finds each one at its `path`, and no field is added that item 20 would rename. A `files[]` on
  the entry now would be item 20's shape without the rest of v2.
- **`--json` keeps one entry for each package, with `tarball` and `integrity` both `null`.** § 7
  of the spec settles that for the final shape, so item 20 only adds `files[]`. Until then the
  summary does not list a package's files, and the manifest does.
- **`unverified` in `--json` follows such a package with how many of its files had no checksum,**
  as `kit@1.0.0 (1/3)`. A package with one file prints as it did.
- **A package's files download one at a time.** `concurrency` stays the number of requests in
  flight, and a run of one package with many files does not use it. Item 16 or later can spread
  files across the pool if a PyPI run shows the need.

**Item 6i finishes what item 6f started in the CLI.** Item 6f builds a command from plugins and
moves `--optional` and `--peer` to npm's. The factory still holds what only npm reads:

- **`--npmrc` and `--rewrite-tarball-host` become npm's descriptors.** A command without npm does
  not have them, and fails on them as on any flag it does not have. It does not warn and carry on.
- **`--prod` stays shared, and each ecosystem decides what it means.** npm skips
  `devDependencies`. PyPI decides with its file readers, in item 18.
- **The help text of `--file`, `--lockfile` and `--prod`, the command description and the example
  specs come from the plugins.** `--lockfile` already takes its values from the ecosystem.
- **`TlsSettings`, `TransportFailureVisibility` and `connectTimeoutFor` leave `registry-npm`** for
  a package `registry-pypi` can import. § 9 of the spec maps `pip.conf` onto the same TLS settings.

**Item 6i settled what that list left open.**

- **A plugin declares facts, and the factory writes the sentences.** `EcosystemPlugin.help` holds
  the ecosystem's name, example specs, manifest file name, `--lockfile` formats and what `--prod`
  leaves out. A command with several plugins names each of them in the same sentences. Item 18
  revisits the shape when PyPI brings more than one manifest.
- **The transport types live in `core`.** `strictTls` and `DEFAULT_PREFLIGHT_TIMEOUT` moved with
  them, because `connectTimeoutFor` is tied to that ceiling. `registry-npm` still exports all five,
  so its API did not change and the conformance harness imports them from where it did.
- **An ecosystem's flag in the registry group is listed before `--timeout`.** That keeps `--npmrc`
  and `--rewrite-tarball-host` where `--help` had them.
- **The command a run prints to reproduce itself carries both flags.** It had never carried them,
  so a rerun could reach other registries than the run did. `flagArguments` writes `--npmrc` the
  way the echo writes `--file`: relative to the working directory.

Text every command prints still names npm in four places, and none belongs to this item:
`--registry`'s description, "optional deps" in `--platform`'s, the examples under "Nothing to
bundle", and the lockfile names in the refusal of a `--lockfile` path that is not a lockfile.

**Item 6j completes the print rule from item 3 before item 10.** Progress events still carry
bare names and versions, and the CLI formats them as `name@version`. They must preserve enough
context to use the ecosystem's formatter and prefix only packages outside the run's effective
default. Ordinary and locked resolution, downloads and the renderer follow the same rule.
Tests cover same-name packages from two ecosystems, a changed default and a non-npm formatter;
npm-only output stays unchanged. [YL-155](https://linear.app/yelev/issue/YL-155) tracks this
corrective follow-up to YL-118 and blocks YL-124, the first `pypib` command. JSON identity and
log-level handling remain with their own items.

**Item 6j settled how an event names its package.** Each package event keeps `name` and
`version`, and gains `ecosystem` and `label`. `core` writes the label with `formatPackage` where it
emits the event, because the emitter already holds the run's ecosystems. The renderer prints the
label and formats nothing itself. A consumer that wants another form still has the identity.
`DownloadRetrying` takes the same two fields, though nothing in `core` emits it yet.

**Item 6k gives each ecosystem a package of its own before item 8 copies the shape.**
[YL-157](https://linear.app/yelev/issue/YL-157) tracks it. Until then `@packall/cli` held npm's
plugin, both commands and every part they share, so a second ecosystem would have added its
plugin and its command to the same package.

**Item 6k settled where each part of a command lives.**

- **`@packall/cli-core` holds what every command shares:** the factory, the descriptors, input,
  prompts, the renderer, the summary, the run handler, and `main`, which runs a command on Node.
  It imports `core` and no ecosystem. The run handler moved as it was. Item 6f had already made
  it take its ecosystems as plugins, and both shipped commands run through it.
- **An ecosystem's package is named for the ecosystem.** `@packall/npm` keeps the backend on its
  main entry and `.npmrc` discovery under `/node`, which adds `layerNpmrc`. Its plugin and
  `npmbCommand` are under `/command`, and `npmb` under `/bin/npmb`. Neither backend entry
  loads `cli-core`. The `Npmrc` service sits with npm's other `.npmrc` code, where `/node` and
  `/command` both reach it, and `.fallowrc.json` gives `/command` and `/bin` zones of their own.
  The package depends on `cli-core` for `npmb`, so installing the backend installs the CLI
  packages, though importing it loads none of them. Item 8 scaffolds `@packall/pypi` the same
  way.
- **The old name stays as a stub until it is deprecated.** `packages/registry-npm` re-exports
  `@packall/npm` and `/node`, so `@packall/registry-npm` has a release that works and names its
  successor. [YL-162](https://linear.app/yelev/issue/YL-162) deprecates it on npm and removes the stub.
- **`@packall/cli` is `packall` and nothing else.** It builds the command from each ecosystem's
  `/command` and installs no other command. `npmb` installs with `@packall/npm`.
- **Tests that run a shared helper through npm stay in `packages/cli`,** which depends on both.
  `cli-core`'s own tests use a stub ecosystem that reads specs and nothing else. The conformance
  suite stays in `packages/cli/e2e`, so the paths it records do not move.
- **A run records `cli-core`'s version, and `--version` prints it.** The `fixed` group keeps it
  equal to every other package's.
- **`@packall/npm` and `@packall/cli-core` are private until the release.** Their version is
  one the registry does not have, so `release` on `next` would publish it. `"private": true`
  keeps the rule that nothing publishes from `next`, and Changesets still versions them. Item 8
  gives `@packall/pypi` the same.

**Item 6l reconciles the pending changesets before item 8 adds to them.**
[YL-158](https://linear.app/yelev/issue/YL-158) tracks it. Items 1 to 6k each wrote their notes
against the item before, so a symbol could be announced in `@packall/cli` and moved out of it by a
later note, though no release ever had it there.

**Item 6l settled how a changeset on `next` is written.**

- **It describes the change from the last stable release on `main`, under the names a consumer
  installs, and names no version.** A symbol added on `next` is described once, in its final
  package and with its final signature. A state that never shipped gets no line. Which release is
  the baseline belongs in the merge request's description: `main` can ship a minor before the
  ecosystems release, and a changelog entry reads as the change itself.
- **Changesets copies a note's whole body into the changelog of every package it names, so a
  note names only packages whose readers need all of it.** A change to what `packall` does goes
  to `@packall/cli`, and to what `npmb` does to `@packall/npm`, which installs it. A change to an
  export goes to the package that exports it now. A note that moves exports from one package to
  another names both. A change with parts for several audiences is several notes, one for each.
- **`@packall/registry-npm` is named only for what reaches the stub itself:** its deprecation,
  its Effect peer range and its build target. Its note sends readers to `@packall/npm`'s
  changelog, which continues the stub's history.
- **`cli-core-extract.md` is the one note that says where `@packall/cli`'s exports went.** A
  note that moves a group of `@packall/core` exports to `@packall/npm` lists them itself.

[YL-159](https://linear.app/yelev/issue/YL-159) repeats the reconciliation before the release.

### Phase 2 — the walking skeleton

| #   | Lands                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 8   | `packages/pypi` scaffold in the shape item 6k gave `packages/npm`: tsdown, Vitest, Fallow zones, changesets `fixed`, docs generator entry                                |
| 9   | In-memory Simple API harness + captured fixtures (`requests`, `numpy`, `cryptography`)                                                                                   |
| 10  | `pypib requests==2.32.3 --layout flat`: exact pins, no dependencies, no filtering; `Ecosystem.formatSpec` and per-ecosystem `Registries`; `--file` under PyPI is refused |
| 11  | The metadata ladder and a one-level walk; the `Registry` per-file operation                                                                                              |
| 12  | Browser `Registry`/`Ecosystem` layers for pypi; web preview from `next`                                                                                                  |

**Item 8 settled what the scaffold holds before PyPI has code.**
[YL-121](https://linear.app/yelev/issue/YL-121) tracks it.

- **`@packall/pypi` has `.` and `/node`, and nothing for a command.** `/command`, `/bin/pypib`,
  their Fallow zones and the dependency on `@packall/cli-core` arrived with `pypib` in item 10,
  laid out as `@packall/npm` lays out `/command` and `npmb`.
- **Other packages reach PyPI the way they reach npm.** `cli-node` may import `pypi-node` and `web`
  may import `pypi`. `cli` imports npm only through `npm-command`, and since item 10 PyPI only
  through `pypi-command`.
- **Both entry points were `export {}`,** with the one lint rule that rejects it disabled on the
  line, and Knip ignored `@packall/core` until something imported it. Each workaround goes with the
  code that makes it unnecessary. Item 9's test file let Vitest's `passWithNoTests` go, and its
  imports of `effect` took that name off Knip's list. Item 10's backend took the main entry's
  exception and the Knip entry. `/node` still exports nothing and keeps its exception until
  `pip.conf` discovery lands there.
- **The package is private and in the `fixed` group, at the version the group holds,** as item 6k
  set up `@packall/cli-core`: a `CHANGELOG.md` with only its heading, a changelog page on the site,
  and API reference pages that list no exports yet. Item 10 added the package to the authored API
  index once it exported something.
- **`@packall/web` depends on the package from item 8, not item 12.** The API reference generator
  reads its source, and `docs:gen`'s `^build` reaches only the packages `@packall/web` depends on,
  so without the dependency a cached run would keep the empty pages after the package gains
  exports.
- **The install smoke test installs `@packall/pypi` beside the packages it depends on alone** and
  imports every entry point, which shows the package needs nothing else to load. Item 8 installed it
  beside `@packall/core`. Since item 10 `@packall/cli-core` joins it for `pypib`, which the test
  starts, and `@packall/cli` installs beside `@packall/pypi`. `pnpm run install-smoke` builds
  every package first through `preinstall-smoke`, so a new package needs no entry in `turbo.json`
  to be built before the test packs it.

**Item 9 settled how a test reaches an index with no network.**
[YL-123](https://linear.app/yelev/issue/YL-123) tracks it.

- **The fake index is an `HttpClient`,** in `packages/pypi/test/fake-index.ts`. The backend
  reaches an index through Effect's `HttpClient`, as `@packall/npm`'s does, so a test provides the
  fake in its place and the backend's own requests, headers and decoding run against it.
  `core`'s `fake-registry.ts` stands in for `Registry`, one level up, for engine tests.
- **It serves what a backend asks an index for, and answers 404 to any other URL.** A project's
  PEP 691 page is at `<index>/<normalized name>/`, and a request that does not accept
  `application/vnd.pypi.simple.v1+json` or `…latest+json` gets 406, so a backend that forgets to ask for JSON fails
  in a test. A file's `.metadata` sidecar is served where the page reports one. A file's bytes
  are served whole, or as one `bytes=` range with 206 and `Content-Range`, and 416 past the end.
  A method other than GET gets 405. The fake logs every URL it is asked for, with its range. HTML
  waits for item 21.
- **A file the page lists and nothing recorded is a defect, not a 404,** so a gap in the fixtures
  cannot pass for the index's answer.
- **The fixtures are pypi.org's own responses,** one directory per project under
  `packages/pypi/test/__fixtures__/`. `index.json` is the page trimmed to the versions
  `projects.json` lists, with each file entry left as the index sent it. A file is kept under its
  own filename, and its sidecar beside it as `<filename>.metadata`, each only where
  `projects.json` asks for it. `requests` 2.32.3 has its wheel, the wheel's sidecar and, since
  item 10, its sdist, which a run that takes every file downloads. `numpy` 2.2.6 has the
  entries of its 55 files, and `cryptography` 45.0.7 the entries of its 37, among them an sdist
  that reports `core-metadata: false`, whose bytes item 11 added. Item 11 also added one version
  of each of requests' four dependencies, with its pure-Python wheel and that wheel's sidecar.
  `.gitattributes` pins the directory `-text`, because a sidecar's bytes have to keep the sha256
  the page gives for them.
- **`packages/pypi/scripts/record-index.mjs` records them, and adds without refreshing,** as
  `record-registry.mjs` does for npm. It checks each sidecar and file against the page's sha256,
  never fetches a file already recorded, and fetches a page only to add a version. A page that
  gains one keeps its recorded entries and `_last-serial`. A test that needs another version, file
  or sidecar adds it to `projects.json` and runs the script, then oxfmt on what it wrote.

**Item 10 settled how a run reaches a second ecosystem's registry.**
[YL-124](https://linear.app/yelev/issue/YL-124) tracks it.

- **The engine reaches every registry through `Registries`, keyed by ecosystem id.** Before it, a
  run built one backend, the default's, and `Registry` took no ecosystem, so
  `packall react pypi:requests==2.32.3` would have asked npm's registry for `requests`. npm and PyPI
  share four old versions of it, so a pin on one of them would have bundled npm's package as
  PyPI's. `layerRegistries`
  builds the service from one `Registry` layer for each ecosystem, and the engine asks each
  package's own. A host that leaves an ecosystem out gets a defect naming it.
- **A run builds the backend of each ecosystem its specs name, and of the default for a lockfile,
  and no other,** so `packall react` constructs no PyPI client. The preflight checks those backends
  at once. The manifest's `registry` stays the first registry of the first root, as § 9 of the spec
  keeps it until v2.
- **Item 6g had settled what `--registry` targets in a mixed run.** A bare value is the default
  ecosystem's and `pypi:<url>` is PyPI's, so one run can override both. A value for an ecosystem the
  run bundles nothing from warns that it is not used, where it had warned that the run fetched from
  one registry.
- **`Ecosystem` gained `formatSpec`, and no method only PyPI has.** `core`'s `formatSpec` wrote
  every spec as `name@selector`, so `pypib requests==2.32.3 --dry-run` would have printed a command
  `pypib` cannot read, and the manifest a spec in npm's syntax. It now asks the spec's ecosystem,
  and npm's writes what `core` wrote. Hex `sha256` needed nothing: `core` verifies it since item 6e.
- **PyPI reads exact pins and takes every file of the pinned version.** A spec keeps its project's
  normalized name, so `Requests==2.32.3` and `requests==2.32.3` are one root. A version is the one
  a file name spells, so `==2.32.3` matches only files whose names spell it so until item 13 brings
  PEP 440. Versions order by their numbers segment by segment until then. Wheels and sdists are both taken:
  item 16 narrows by wheel tag and item 22 adds the sdist warning.
- **A file keeps the name the index served it under, in every layout.** `flat` holds the files side
  by side. The other layouts place each under its project's normalized name, `requests/<file>`,
  until item 19 writes the `simple/` index. A per-spec archive is named for the package as it
  prints, `requests==2.32.3`. A file's manifest entry carries its digests as `hashes`, the name
  item 20's `files[]` uses.
- **The backend reads PEP 691 JSON at API version 1.x.** An index that answers with HTML is refused,
  naming the media type it sent, until item 21. The preflight is a `HEAD` of the first index, which
  stays cheap where the root page lists every project. `--registry pypi:` entries are the indexes in
  order, `https://pypi.org/simple/` without any, and `--registry-fallback` reaches the next. Neither
  credentials nor `pip.conf` are read yet, so `/node` still exports nothing.
- **`pypib --file` is refused with "Python input files are not supported yet".** Its help names
  `pyproject.toml` already, the file items 17 and 18 read.
- **The browser runner's `packall` takes `-e pypi`,** through its `fetch` transport, since
  pypi.org and files.pythonhosted.org send `access-control-allow-origin: *`. `/run` registers
  `pypib` in item 23.

Three gaps predate the item and stay open. A fixed command reads another ecosystem's prefix as part
of its own spec, so `pypib npm:react` fails as an invalid pin and does not name `packall`. A version
that is not published prints as `requests@9.9.9` in `VersionNotFoundError`, and a 401 suggests an
`.npmrc` line. A mixed run's output does not nest yet: item 19 does that.

Two gaps are this item's own. The PyPI backend reports a connection failure by its outermost
message, where npm's `describeTransport` walks down to the cause, and it retries on a fixed
exponential schedule without npm's jitter. Both close by moving npm's versions into `core` beside
the transport types, for both backends to use.

**Item 11 settled how the walk learns a PyPI version's dependencies.**
[YL-125](https://linear.app/yelev/issue/YL-125) tracks it.

- **`Registry.Service.metadata(manifest, dist, registry)` answers for one file:** `Read` with the
  edges it declares, or `Unknown` with why it cannot tell. It fails only when the registry cannot
  be asked. npm's backend answers from the packument it already holds, so an npm run makes no
  extra request and moves no conformance case.
- **`Ecosystem.metadataFiles(manifest)` says which files to ask about, in order, and `core` takes
  the first that answers `Read`.** Which file speaks for a version is a rule, so it is a method on
  the seam. PyPI names its wheels in page order, then the rest. Items 15 and 16 can hand it the
  environment, so a version's edges come from the file pip would install there.
- **`core` holds the memo beside the packument memo, keyed by ecosystem, registry, manifest and file
  URL,** since a backend may answer from the manifest and two manifests can list one URL, as
  `--rewrite-tarball-host` allows. It keeps the pending answer, so two edges that select one version
  in the same wave share one request, and every walk of the run reads the same answer. A failure is
  not kept, as a packument is kept only once read: the fibers waiting share it, and a later ask
  tries again. A version no file can describe keeps no edges, and the run warns, naming each file
  and why.
- **The backend reads a file the cheapest way the index allows.** The PEP 658 sidecar where the page
  reports one, under `core-metadata` or PEP 714's `dist-info-metadata`; for a wheel without one, a
  `bytes=-65557` request for its end, the end record and the longest comment it can carry, then the
  central directory and the `METADATA` entry where the end does not hold them; for an sdist, the
  whole file, inflated with `DecompressionStream` and read header by header up to the archive's end
  marker, where inflating stops, with the name and size a GNU or PAX record gives over the header's. A sidecar or range the host does not serve leaves the next way to
  try, and so does a 206 that names no byte range. Any other failure stops the run, as a failed
  download does. Text read from a file loses its control characters, since a reason reaches the
  terminal, and an archive entry over 16 MiB is not kept, in a `.tar.gz` as in a ZIP. A file that
  names no `Metadata-Version` is not core metadata, so an HTML page served as a sidecar answers
  `Unknown`, and so does one whose `Metadata-Version` is not 1.x or 2.x, a major the spec says a
  reader must not guess at; the next file is tried.
- **A sidecar is checked against the sha256 the page gives for it, and an sdist against its own,
  before either is read.** A mismatch fails the run with `IntegrityError`, as a download's does, so
  the dependencies read are those of the bytes the bundle verifies. The backend takes the host's
  `Digest` for it, which every host already provides for downloads.
- **An sdist's `PKG-INFO` counts only when PEP 643 makes it binding:** `Metadata-Version` 2.2 or
  a later 2.x, with `Requires-Dist` not named in `Dynamic`. `cryptography`'s sdist `PKG-INFO` is 2.4 and
  declares nothing dynamic, so it is read; `requests`' is 2.1, so it is not.
- **A dependency's specifier is a PEP 440 range, read with `@renovatebot/pep440`.** Requests'
  dependencies are all ranges, so exact pins alone would bundle none of them. A specifier takes its
  newest valid release that is not yanked, with PEP 440's own prerelease rule, decided for the whole
  set: a clause other than `!=` that names a prerelease admits them to every clause, and otherwise
  only final releases count, unless none satisfies the set. PEP 508's
  trailing comma, `(>=2.5, <4,)`, is dropped before the library reads the set. Item 13 keeps root
  ranges, version order and the test table.
- **A dependency gated on `extra ==` a named extra is not followed,** since nothing asks for an
  extra before item 14. `extra == ''` holds when none is asked for, so it is followed. Any other
  marker is not evaluated: its edge is followed, and it is optional, so a dependency that may apply
  nowhere cannot stop the run. The walk is `core`'s own and goes as deep as the edges do, which for
  `requests` is one level, since its dependencies' edges all need an extra.
- **A version is yanked when every one of its files is.** An exact pin still selects it, and so
  does a dependency's specifier that is one `==` or `===` without a wildcard, as PEP 592 says.
- **`PypiEcosystem.formatSpec` writes a dependency's specifier after its name,** `idna<4,>=2.5`,
  and a bare name for a tag, where it had written every spec as `name==…`.
- **The browser runner reads the sidecar the same way, and a range only where the host allows it.**
  A `Range` request is not CORS-safelisted, so it needs a preflight, and `Content-Range` reaches
  the page only where the host exposes it. Without it, a 206 names no range, so a wheel without a
  sidecar falls through to its sdist. Item 12 checked what pypi.org's hosts send.
- **A PyPI edge's label is `requires`,** so a reason reads `requires:requests==2.32.3`.
- **A run that changes the walk is timed.** `react-scripts@5.0.1 --dry-run`, 1,349 packages from
  npmjs, took 45.3, 49.8 and 49.8 s on this item's walk and 54.7, 51.6 and 46.8 s on `next`'s,
  run alternately. The network decides both.

Five gaps are this item's own. The part of a wheel a byte range fetches is not checked, since the
page's sha256 is of the whole file. An sdist read for its metadata is downloaded again when it is
bundled, and so is a wheel whose host ignores `Range` and sends it whole. A ZIP64 wheel and an sdist
that is not a `.tar.gz`, `.tgz` or `.zip` cannot be read, so their versions are walked without
dependencies, with the warning. A `Requires-Dist` line that is not a requirement is dropped without
a warning. A skipped edge prints as `name@requirement`, `idna@<4,>=2.5`, in `core`'s warnings, which
do not ask the ecosystem to write the spec.

**Item 12 settled what pypi.org's hosts send a page, and what the runner does with it.**
[YL-126](https://linear.app/yelev/issue/YL-126) tracks it.

- **What the hosts send was checked on 2026-10-25,** with `curl` sending an `Origin`, and with
  `fetch` from a Chromium page at another origin:

    | Request                                                 | Answer                                                                                                                                    |
    | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
    | A Simple API page, `GET` with PEP 691's `Accept`        | 200, `access-control-allow-origin: *`, exposing only `X-PyPI-Last-Serial`. That `Accept` is CORS-safelisted, so a page sends no preflight |
    | A preflight to `pypi.org`                               | 200, allowing `GET` and `Content-Type`, `If-Match`, `If-Modified-Since`, `If-None-Match` and `If-Unmodified-Since`                        |
    | A sidecar or a whole file from `files.pythonhosted.org` | 200, `*`, exposing `Content-Length`, `Content-Range` and `Accept-Ranges`                                                                  |
    | A preflight for `Range` to `files.pythonhosted.org`     | 204, allowing `Range` and `Accept-Encoding`, kept for a day                                                                               |
    | `bytes=0-99`, or a suffix no longer than the file       | 206 with `Content-Range`, which the page reads                                                                                            |
    | A suffix longer than the file, `bytes=-65557` on 64,928 | 416 with no CORS headers, where RFC 9110 serves the whole file. The page sees "Failed to fetch"                                           |
    | A range that starts past the end                        | 416, with CORS headers                                                                                                                    |

    Every wheel checked on pypi.org has a sidecar: each recorded page, and all 2,393 of `six`'s,
    `pytz`'s, `setuptools`' and `simplejson`'s. A run against pypi.org should read no wheel by range,
    so the ranged read is for other indexes.

- **The backend asks for no more of a wheel's end than the page says the file holds.** It reads
  PEP 700's `size`, and its first range is the smaller of 65,557 bytes and the file. A `size` under
  the end record's 22 bytes counts as absent, since no archive is that short, and `bytes=-0` gets the
  same 416. Without the cap, requests' 64,928-byte wheel without its sidecar gets 416. Node reads the
  416 as a way that did not work and goes on to the sdist. In a page, by the code's path from a
  failed fetch, it is no answer, retried, and stops the run. The fake index answers a suffix longer than the file with 416 now, as the host does, where it had
  served the whole file, so the test that read requests' wheel by range had passed against an
  answer pypi.org's host does not give.
- **Each command names packall; a backend names nothing.** `USER_AGENT` is `@packall/cli-core`'s,
  since `packall`, `npmb`, `pypib` and the runner all reach a backend through a plugin, and a plugin
  may import cli-core where `@packall/cli` would be a cycle. A program that builds a backend itself
  passes `headers`, which PyPI's backend now takes as npm's does, and sends no `user-agent` of
  packall's without it.
- **The runner's transport drops `user-agent`,** whoever set it. Every command does, and it is not
  CORS-safelisted, so a browser that sends it preflights every request, and none of the three hosts
  allows it: `registry.npmjs.org` answers the preflight 404. Chromium leaves the header out of a
  `fetch` on its own, which is why the runner's npm runs worked there.
- **No browser `Registry` or `Ecosystem` layer was needed.** Since item 10 the runner's `packall`
  builds PyPI's backend from `pypiPlugin` and the page's `Transport`, as it builds npm's, and
  `PypiEcosystem` comes with the plugin. The test that `pypib` and `packall -e pypi` reach one
  backend waits for `pypib` in the runner.
- **The web preview already deploys from `next`.** Vercel builds every branch, so `next` has a
  preview at its branch URL, behind Vercel's login as each merge request's is.
- **`pypib` in the runner and soft-disabled flags stay with item 23,** where § 7 puts them. YL-126
  still lists both, from before the table moved them. PyPI has no flag of its own yet to disable.

Three gaps are this item's own. An index whose page gives no `size`, or one above the file's real
length, and that answers a suffix longer than the file with 416 still leaves a small wheel unread on
Node, and stops a run in a page when the 416 carries no CORS headers. Only Chromium was checked.
Firefox and Safari, the browsers the transport's change is for, were not. `pypib requests==2.32.3
--layout flat` in the `next` preview, YL-126's measure of done, waits for item 23, and the runner's
`packall -e pypi requests==2.32.3 --layout flat` ran in a local Chromium, five packages and no
warnings, but not on the preview, which is behind Vercel's login.

### Phase 3 — make it correct

| #   | Lands                                                                                  |
| --- | -------------------------------------------------------------------------------------- |
| 13  | PEP 440 over `@renovatebot/pep440`, with its test table                                |
| 14  | PEP 508 markers, extras, direct references                                             |
| 15  | Per-environment resolution and the conflict rule; `--python` and its default           |
| 16  | Wheel tags and `--platform`; the size threshold for every ecosystem, with size probing |

The guards that stop a bundle that looks complete and is wrong land here.

**Item 13 settled what PEP 440 means here, and how much of it the library answers.** No Linear issue
tracks it: YL-86 has no "Ecosystems #13" among its sub-issues.

- **The open question in § 8 is answered: the library reads and orders versions correctly up
  to 15 digits in a number, and matches specifiers incorrectly.** `@renovatebot/pep440` 5.0.1 was run on 2026-11-01 against
  Python's `packaging` 26.3 over 49 version strings and 76 specifiers. Validity agreed on every
  version, and order on all 2,025 pairs. Specifier validity differed on 2 of 76, and 162 of 2,745
  matches differed:

    | Asked                    | PEP 440                                                 | The library                                                                                             |
    | ------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
    | prereleases              | named in one clause, admitted to the set                | admitted to that clause alone, which `ecosystem.ts` had already worked around                           |
    | local versions           | `==1.0` takes `1.0+abc`, and `<=1.0` too                | agrees, but `clean("1.0+abc.1")` writes `1.0+abc,1`                                                     |
    | `===`                    | the text, so `===1.*` holds for no real version         | reads `===1.*` as a prefix and takes every 1.x                                                          |
    | `==1.*`                  | `1` is in `==1.0.*`, its release padded with zeros      | `==1.*` agrees, `==1.0.*` refuses `1`, `==1.0.0.*` refuses `1.0`, `!=1.0.*` takes `1`                   |
    | `~=`                     | `~=1.4.5` is `>=1.4.5,==1.4.*`                          | agrees on all of the table                                                                              |
    | `>V` and `<V`            | `>1.0.post1` takes `1.0.post2`, `<1.0rc1` takes `1.0a1` | refuses any candidate with V's release, whatever follows, and ignores the epoch: `>1.0` refuses `2!1.0` |
    | a wildcard with a suffix | `==1.0a1.*` is not a specifier                          | reads it                                                                                                |
    | a trailing comma         | `>=1.0,` is a specifier in `packaging`                  | refuses it, which `parseRequirement` works around                                                       |

- **The library keeps reading and ordering; `packages/pypi/src/versions.ts` matches.** Decision 34
  stands for what it answers correctly, and a patch of ours would not reach anyone who installs the
  package. The operators take about 60 lines over `Pep440.explain` and `Pep440.compare`, and
  `Pep440.filter`, `validRange`, `valid` and `rcompare` are no longer called. A comparison of the module with
  `packaging` over the same table finds no difference, apart from the digit limit below. Where the
  PEP's text and `packaging` could be read two ways, `packaging` decides: `>1.0a1` takes `1.0.post1`,
  and refuses `1.0a1.post1`.
- **`packages/pypi/test/__fixtures__/pep440.json` is the test table.** It holds version order and
  equality, what each specifier admits and refuses, specifiers that do not read, and what each
  selects under the prerelease rule. Its answers were checked against `packaging` 26.3 by
  `packages/pypi/scripts/check-pep440-table.py` before
  they were checked in. No test runs Python, so a change to the table runs that script by hand.
- **A root reads every PEP 440 specifier, and each reads as a `Range`, a pin too.** `requests>=2.31,<3`,
  `requests~=2.32`, `requests==2.*`, `requests==2.32.3` and `requests===2.32.3` are written without
  spaces. Extras, markers and direct references are refused until item 14. A specifier that does not
  read is refused, naming itself, before the index is asked.
- **`Exact` is the walk's, and a key.** `resolve.ts` asks for each selected version by its key, and
  has to get that version back, so a spec cannot share the selector without selecting differently
  there. A pin at the root selects as a dependency's does.
- **A bare name lands here, as § 5 of the spec has it:** the newest final release that is not yanked,
  which never expands, so `--all-versions` applies to a range only. With no such release it fails
  naming the versions there are, unless `--include-prerelease` admits one. No other item held it.
- **Spellings of a version are one version.** A page's files group by a key built from the parsed
  version with its release's trailing zeros dropped, so `foo-1.0-RC1.tar.gz` and
  `foo-1.0rc1-py3-none-any.whl` are one `1.0rc1` with both files, and `1.0` and `1.0.0` are one
  version under the normal form of whichever is listed first. A file keeps the name the index served
  it under. This is what item 10's note left to this item.
- **A pin takes a yanked version only when nothing else satisfies it,** as PEP 592 has it. With `1.0`
  yanked and `1.0+cpu` live, `==1.0` takes `1.0+cpu`. With both live it takes `1.0+cpu`, the newest of
  what it admits, as a dependency's does.
- **`===` compares against the spellings a version's files use, and nothing else,** kept as
  `spellings` in its metadata, since PEP 440 makes it string equality. With only
  `foo-1.0-rc.1.tar.gz` listed, `foo===1.0-rc.1` finds the version and `foo===1.0rc1` does not.
- **`--force-spec` asks the ecosystem.** `Ecosystem.namesVersion(selector, version)` says what a spec
  names, and defaults to an exact selector of that version, so npm's answers stay. For PyPI a bare
  name, in any case, names every version, and a pin names what PEP 440 calls equal to it, so `foo==1.0`
  names an output planned as `1.0.0`. An output keeps a version's normal form and not its spellings,
  so a `===` names any spelling of its version: `foo===1.0.0` names a `1.0`, including one whose files
  do not spell it so. **A range naming an output is deferred.** `--force-spec` reads the shared grammar,
  as the spec's § 1 says, but a range names none, as npm's does, and its value splits at commas, so
  `foo>=1,<2` does not reach the parser whole.
- **Versions order by PEP 440 everywhere, and text it cannot read sorts first.** `Pep440.compare`
  throws on such text, and an index can list any, so `compareVersions` keeps it apart. Only a `===`
  that spells it selects one, which is PEP 440's escape hatch for them.
- **A number of more than 15 significant digits in a public version makes it unreadable.** The
  library holds numbers as doubles, so `20260101123456788` and `…789` compare as one, and a version
  would print altered. Such a version is text: a specifier naming one does not read, and only `===`
  selects one. This is a limit of PEP 440's support, stated in the README. `1.0000000000000001` is `1.1`
  and reads.
- **Local versions are read here, not by the library.** It reads a segment with `Number`, so
  `1.0+0x10` would be one version with `1.0+16`, and `==1.0+1e21` would rebuild as `1.0+1e+21`, which
  `Pep440.compare` throws on, and a hostile `Requires-Dist` would stop the run. `versions.ts` splits the
  local version off, hands the library the rest, and orders local segments by PEP 440's rule, so these
  and a long number in a local version are ordinary versions.
- **A version key can be any text.** `manifestsOf` builds the keys with `Object.fromEntries`, so
  `foo-__proto__.tar.gz` is a version `===__proto__` selects, where assigning it had set the object's
  prototype.
- **`===` takes letters, digits and `.!+_*-` only.** PEP 440 lets it hold nearly anything, and a
  root's text is echoed into the command to paste, whose double quotes do not stop `$()` or
  backticks. A version holding anything else cannot be selected, which the README states.
- **The command printed to run again quotes `<`, `>` and `*`.** `quoteArgument` left them bare, so
  `pypib requests>=2.31` pasted into a shell would write a file named `=2.31`. npm's ranges take the
  same fix. No conformance case has such a spec, so no snapshot moved.

Two gaps are this item's own. A yanked final release does not count as one when a specifier falls
through to prereleases, so `>=0.5` with `1.0` yanked and `1.1a1` listed takes `1.1a1`.
`--include-prerelease`'s help says it lets prereleases satisfy ranges, and under PyPI it also admits
them to a bare name; item 24 words this.

The library's defects are not reported upstream yet.

**Item 14 settled what PEP 508 means here, and where item 15 takes over.** No Linear issue tracks
it: YL-86 has no "Ecosystems #14" among its sub-issues.

- **A requirement and a marker are read by PEP 508's grammar, as `packaging` reads it.**
  `packages/pypi/src/requirement.ts` reads a name, extras, a specifier with or without parentheses,
  a direct reference and a marker, where item 11 split the line. `marker.ts` reads and evaluates
  markers. A `Requires-Dist` line whose marker does not read is not a requirement, as `packaging`
  has it, so it joins the lines item 11 drops without a warning.
- **`packages/pypi/test/__fixtures__/pep508.json` is the test table.** It holds eight environments,
  six of them complete, and markers with what each answers in one of them, markers and requirements
  that do not read, and what each requirement reads as. `packages/pypi/scripts/check-pep508-table.py`
  checked its 214 answers against `packaging` 26.3 on 2026-11-06, and none was wrong. A specifier is
  read clause by clause, and a clause holding a space anywhere but after its operator does not read,
  so `foo ==1 0` is not `==10`. An answer in an environment that leaves
  variables out is checked against every full environment in the table that agrees with it. The
  reader differs from `packaging` in two places, both in the table. A string holding a backslash
  does not read, where `packaging` reads it as a Python literal, so `'li\nux'` would mean two things.
  A comparison of two variables or of two strings is left to the environment, where `packaging`
  compares a variable's value with the other variable's name, or fails.
- **A marker has three answers: it holds, it cannot hold, or the environment decides.** `and` and
  `or` follow Kleene's logic, so `python_version < "3.10" and extra == "socks"` cannot hold when no
  extra is asked for, whatever the interpreter. `python_version`, `python_full_version`,
  `implementation_version` and `platform_release` compare as versions, through `versions.ts`, where
  the operator and the other side read as one specifier, and every other comparison compares text,
  where `<` and `>` hold for nothing and `~=` and `===` mean nothing, as in `packaging`. `extra` is
  each extra asked for, normalized as PEP 685 says, and the empty string. The marker holds when it
  holds for any of them, as pip has it.
- **No interpreter or platform is chosen yet, so a marker knows only the extras.** `PypiEcosystem`
  evaluates every marker with an empty environment. A dependency whose marker cannot hold is not
  followed. One whose marker holds in every environment is required, and one the environment
  decides is followed and optional, as item 11 had every marker. Item 15 hands the ecosystem its
  interpreters and item 16 its platforms, and `evaluateMarker` already takes their values.
- **Extras reach the walk as `features`, which `core` carries and never reads.** `PackageSpec` and
  `EdgeTarget` gained them, and `followsEdge` is handed the features its package was asked for. A
  package asked for with other features has other edges, so the walk expands a version once for each
  set it is asked for and records it once, by key. Without that, `requests[socks]` reached after a
  plain `requests` in the same walk would have kept the plain one's edges. `requests` and
  `requests[socks]` are two specs, and `per-spec` writes one archive for both, holding both closures,
  as it does for any two roots at one version.
- **Whether an edge stops the run is the ecosystem's, through `Ecosystem.requiresEdge`.** It answers
  with the features as `followsEdge` does, and defaults to `!edge.optional`, so npm's answers stay. A
  dependency an extra asks for is required once the extra is asked, so `requests[socks]` fails when
  PySocks cannot be resolved, where reading `optional` from the edge would have warned.
- **A spec is a PEP 508 requirement.** `requests[socks]>=2.31` and `requests (>=2.31)` read, and a
  spec prints with its extras, quoted in the command to run again. A spec with a marker is refused:
  which environments a root applies to is per-environment resolution, item 15's. A direct reference
  is refused, since no index serves it, where an edge that is one is warned about and skipped, as
  FR-20 has it. `requests@2.32.3` suggests `requests==2.32.3`, as § 1 of the spec says, and
  `requests[socks]@2.32.3` suggests `requests[socks]==2.32.3`.
- **`requests[socks]==2.32.3` bundles six packages,** PySocks 1.7.1 among them, recorded for the
  test. Against pypi.org, `fastapi[standard]==0.115.0 --dry-run` resolved 45 packages where
  `fastapi==0.115.0` resolved 10.

- **The walk changed, so it was timed.** `react-scripts@5.0.1 --dry-run`, 1,349 packages from npmjs,
  took 53.4, 54.3 and 47.1 s on this item's walk and 49.3, 55.5 and 48.0 s on `next`'s, run
  alternately on 2026-11-06.

Five gaps are this item's own. The dry run's summary names a root without its extras, as it names
one without its specifier, so `fastapi[standard]` and `fastapi` both print as `fastapi → 0.115.0`.
Printing the extras needs PyPI's syntax, which `cli-core` does not have and the root's printed spec
does. A dependency whose marker holds a backslash is dropped without a warning, though `packaging`
reads it and pip would install it. `extras` and `dependency_groups`, which only a lockfile's markers
name, are left to the environment until item 17 reads lockfiles, and a lockfile's edges are followed
with no features. A spec's marker waits for item 15.

Item 15 inherits two questions. The walk caches a package's edges by its key and features, so a
resolution per interpreter needs an environment in that key, or a walk state of its own for each
environment. And in a full environment a comparison `packaging` cannot make, such as `~=` or `===`
on text, is left to the environment, where `packaging` fails: item 15 decides whether the run should.

**Item 15 settled how a bundle resolves for each interpreter.** No Linear issue tracks it: YL-86 has
no "Ecosystems #15" among its sub-issues.

- **Item 14's first question is answered with a walk of its own for each environment.**
  `Ecosystem.environments()` names the environments a bundle installs into, and `core` walks each
  root version once in each, handing the environment to `selectVersions` as
  `VersionSelection.environment` and to `followsEdge` and `requiresEdge` as a third argument. The
  walks share one state, as every walk of a run did: packuments, file metadata and the edge cache,
  which is keyed by the environment beside the package and its features. What a walk selects and
  settles stays its own. A root's versions are selected for each environment, so a bare `requests`
  selects three, listed best first across them, and its closure for each version is the union over
  the environments it was walked in. `--max-versions` applies in each environment, since cutting
  across them would leave the oldest interpreters with none. An ecosystem has one environment by
  default, `undefined`, which stands for no one environment everywhere it appears: in
  `VersionSelection.environment`, the arguments of `followsEdge` and `requiresEdge`, and a
  lockfile's graph. So npm walks once, as before, and no conformance case moved.
- **An installation that holds one version is a property of the ecosystem,
  `Ecosystem.installsOneVersion`, and the conflict rule follows from it.** When a walk has nothing
  left to expand, each package more than one selector reached also gets the best version all of
  them admit, and its edges are walked in turn. Which versions the selectors admit together is
  `Ecosystem.sharedVersions`, which by default intersects what each admits alone. PyPI joins the
  specifiers into one set first, as pip does, so PEP 440's prerelease rule applies to the set: with
  `1.5rc1` and `2.0` listed, `>=1` and `<2` share `1.5rc1`. When no version satisfies all of the
  demands, the version satisfying the required ones is taken, with a warning naming the optional
  ones it leaves out. When none satisfies the required ones, the walk fails with
  `VersionConflictError`, which names each required edge and its best match. A shared version is
  recorded with the reason of the first edge to ask, as the walk already records two edges that ask
  for one pair. npm's `installsOneVersion` is `false`.
- **A demand counts only where the installation reaches it.** Each edge's best match is still
  walked, so its dependencies are bundled, but where `x ^1` and `x !1.1.0` settle on 1.0.0 the
  installation never holds `x` 1.1.0, and its `z ^2` cannot conflict with a `z ~1` pip satisfies.
  A demand counts when it is reachable from a root through versions the installation holds, and a
  demand made by a version asked for with features only while a counting demand asks for that
  package with the same features. So a dependency of a version that lost, of an extra no one asks
  for any more, or of a cycle no root reaches any longer, does not count. A demand is required only
  when every edge on its path from a root is, so what only a platform-conditional dependency leads
  to warns rather than fails until item 16 adds platforms. Every edge is recorded as a demand,
  though each pair is fetched and expanded once, and a required edge that cannot be resolved, in an
  ecosystem that installs one version, fails the walk only if it counts.
- **What the installation holds is computed afresh whenever a walk runs dry,** from every version
  the walk kept: for each package, the version its counting demands settle on where they disagree,
  otherwise each one's best match, and nothing when none counts. Which demands count depends on
  what is held, so the passes repeat until one gives an answer already seen. The tasks that add a
  shared version are not demands. Where the passes settle, a counting conflict or failure fails the
  walk once nothing is left to walk. Where they cycle between answers, as when two packages' newest
  versions each refuse the other, each answer's shared versions are bundled and the walk only warns,
  since the passes alternate every package at once and an installation can exist that none of their
  answers is.
- **An environment a root's walk cannot complete is left out for that root, with a warning, and the
  run fails only when the root is resolved in none.** One no version of the root installs on is
  skipped without a warning. With every interpreter from 3.8 by default, a closure whose newest
  dependency dropped 3.8 would otherwise fail runs that work on every interpreter in use. Only
  `NoMatchingVersionsError` and `VersionConflictError` leave an environment out; a failure no
  environment decides, such as a missing package or an unreachable index, fails the run at once.
  The warning names the root, the environment and why. A walk records its packages in the run's
  state only once it completes, so a walk left out adds none. With one environment, any failure
  fails the run as before. Whether an interpreter `--python` names, rather than the default, should
  be left out at all is open: `--python 3.8` alone fails where `--python 3.8,3.12` warns.
- **Item 14's second question is answered: the run does not fail.** A comparison `packaging` cannot
  make, such as `~=` on text, leaves the marker to the environment, so the dependency is followed
  and optional. pip fails installing the package that declares it, in that environment, whatever
  the bundle holds, so failing the run would refuse every other package for one package's
  metadata. Bundling the dependency costs one optional package. No environment is complete before
  item 16 in any case, since none names a platform.
- **`--python` is PyPI's flag, and a value is a release series.** `3.12`, `3.11,3.12`, `3.10-3.13`
  and `cp312` read, with commas, whitespace or a repeated flag between them, as `--platform` takes.
  A `cp` tag means CPython alone, and a version any implementation; where both name one series the
  version is kept. A value that names no interpreter fails the run when PyPI's backend is built,
  before the index is asked. The flag is in the options reference, `versions-and-platforms.mdx`
  explains it, and a shared link carries it, as FR-W5's amendment lists.
- **Without `--python`, a bundle installs into every Python from 3.8 to 3.15.** The lower bound is a
  choice: a target older than the newest interpreters is the case decision 32 guards, and 3.8 keeps
  a few years of them while an older one is asked for by name. 3.15 is the newest released. A
  version means any implementation, so the default follows a dependency only PyPy needs.
  `PYTHON_VERSIONS` holds the list, so it needs an entry each October, and the flag's help is built
  from it. Steps 1 and 2 of § 2.2 of the spec, `.python-version` and `requires-python` in the
  input, wait for items 17 and 18 to read the files. Step 3 says every interpreter with published
  wheels: reading which a closure's wheels name is item 16's.
- **The run says which interpreters it resolves for before it starts,** as
  `python: 3.8–3.15, every interpreter (--python narrows it)` or `python: 3.12`, through `notes` on a
  plugin's backend, which `cli-core` prints under the warnings and leaves out under `--quiet` and
  `--json`. The manifest records them as `options.python`, each as it was asked for, in the options
  block v1 already lets each ecosystem fill. Item 20 keeps the key.
- **What an interpreter tells a marker:** `python_version`, and for a `cp` tag `implementation_name`
  and `platform_python_implementation`. `python_full_version` is not known from a series, and a
  comparison of it is answered when every release of the series answers it alike: x.y.0, each
  patch the comparison names with those on either side, and one past the highest. So
  `python_full_version < "3.12"` cannot hold on 3.12, and `>= "3.9.2"` is left to the environment on
  3.9. `implementation_version` is CPython's full version, so it is answered the same way under a
  `cp` tag. `in` and `not in` look for text inside text, which no handful of releases stands for, so
  the environment decides them. `packaging` answers for a released interpreter, so a prerelease
  series' full version is not among those tried.
- **A version is selected for an interpreter when one of its files' `requires-python` admits some
  release of that series,** tried on the same releases, which is how `!=3.9.0,!=3.9.1,>=3.7`, the
  value on `cryptography`'s files, admits 3.9. The page's `requires-python` is read for each file,
  and a value PEP 440 cannot read admits every interpreter, as pip ignores it. An exact selector
  ignores the environment, since the walk asks for a version it already selected that way. A
  specifier whose matches install only on other interpreters fails naming the environment, as the
  recorded index, which holds urllib3 2.8.0 alone, gives it:
  `No published version of urllib3 satisfies "<3,>=1.21.1" for Python 3.9.`
- **A spec's marker is its `condition`, which `core` carries and never reads.** `PackageSpec`
  gained it, `Ecosystem.conditionHolds` reads it, and a root is walked only in the environments its
  condition can hold in. A spec whose condition holds in none fails with `InvalidSpecError` before
  any registry is asked. `formatSpec` takes it as a fourth argument, so the command to run again
  keeps it, and `dedupeSpecs` keeps specs with other conditions apart. A root's marker is evaluated
  with no extra, as pip evaluates a top-level requirement's.
- **`packages/pypi/test/__fixtures__/environments.json` is the test table:** what `requires-python`
  admits for a series, values that do not read, and what markers answer for a `--python` value.
  `packages/pypi/scripts/check-environments-table.py` checked its 60 answers against `packaging` 26.3
  on 2026-11-06, over patch releases 0 to 99 of each series and, for a marker, CPython and, for a
  plain version, PyPy, on Linux, Windows and macOS. None was wrong.
- **Against pypi.org on 2026-11-06,** `requests==2.32.3 --dry-run` resolved 8 packages for every
  interpreter and 5 with `--python 3.12`, and a bare `requests` selected three versions.
  `fastapi[standard]==0.115.0` resolved 84 for every interpreter and 43 for 3.12, where item 14,
  with no interpreter, resolved 45: `exceptiongroup` and `tomli` ask for Python before 3.11. No run
  warned.
- **The walk changed, so it was timed.** `react-scripts@5.0.1 --dry-run`, 1,349 packages from npmjs,
  took 50.3, 48.0 and 53.2 s on this item's walk and 44.3, 50.6 and 53.1 s on `next`'s, run
  alternately on 2026-11-06.

Seven gaps are this item's own. A version's `Requires-Python` in its metadata is not checked, only
the page's, which pip reads first. A root that installs on none of an environment's versions is
skipped there without a warning, so `numpy==2.2.6 --python 3.9,3.12` bundles for 3.12 alone and says
nothing of 3.9. A walk left out of an environment still prints the warnings it raised. A shared
version is recorded with one reason. A lockfile's graph is followed for no environment, which item
17 decides. Demands are settled within one root's walk, so two roots installed into one environment
are not settled against each other: `pypib a b`, where `a` needs `lib !1.1.0` and `b` needs
`lib ^1`, holds each one's best match and not the version both accept. Whether the conflict rule
spans roots is open, and item 18's files, which hold many roots, make it pressing. An invalid
`--python` in a run with no PyPI spec is not reported, as `--npmrc` in a run with no npm spec is
not. The conflict rule is no resolver: it never tries an older version of a package to satisfy
another, which § 13 of the spec names.

Item 16 takes the rest. An environment gains a platform, so markers on `sys_platform` and the rest
are answered and a conflict between edges only a platform decides becomes one. A selected version's
files narrow by wheel tag, and `requires-python` could narrow them too, which this item left to the
same place. `metadataFiles` can take the environment, so a version's edges come from the file pip
would install there. The default narrows to the interpreters whose wheels a closure publishes.

**Item 16 lands as three merge requests, settled on 2026-11-13.** No Linear issue tracks it: YL-86
has no "Ecosystems #16" among its sub-issues. 16a narrows a version's files by wheel tag and gives
PyPI `--platform`. 16b gives an environment a platform and narrows the default interpreters. 16c
brings the size threshold for every ecosystem, with size probing. Three questions were settled
before any of them:

- **An environment carries a platform only under `--platform`.** Without it there is one
  environment per interpreter and a marker on the platform is left to the environment, as item 15
  has it, so a default run walks no more than it did. Walking every interpreter on a fixed set of
  platforms would make conflicts exact everywhere at five times the walks.
- **The default interpreters narrow per root, after the walks.** Without `--python`, an
  interpreter is left out for a root when a package in its closure there publishes compiled wheels
  and none for that interpreter, and every interpreter is kept, with a warning, when that would
  leave none. A hook on the seam decides it in `core`, so a program that calls `plan` gets the
  bundle `packall` gets. The command printed to run again does not name the interpreters chosen,
  as it does not pin a bare spec, and the manifest records them and where they came from. Keeping
  every interpreter a compiled wheel names would keep 3.14 for one package's `cp314` wheel while
  another holds only its sdist there.
- **npm's sizes are bounded before they are probed.** A packument gives a tarball's `unpackedSize`
  and `fileCount`, not its compressed size, and the two bound it. Only a bound that crosses the
  threshold is probed, with `bytes=0-0`. `registry.npmjs.org` answers that with `Content-Range`,
  measured on 2026-11-13, but exposes no header to a page, so the browser runner uses the bound and
  says so. Three platform packages were 2.4 to 2.9 times their tarball unpacked.

**Item 16a settled how a version's files narrow.**

- **`Ecosystem.bundledFiles(manifest, environments)` says which files of a version a bundle holds,**
  given the environments it was resolved in, which `ResolvedPackage.environments` records. It
  defaults to every file, so npm moves no conformance case. The engine applies it once a
  resolution is complete, to every package, a lockfile's too, for which `environments` is
  `[undefined]`. A package it keeps no file of keeps every file, with a warning, since a package
  with none would leave the bundle short of it.
- **PyPI selects a version for an environment only when one of its files installs there,** as pip
  considers only compatible files: the file's own `requires-python` admits the interpreter, and a
  wheel's tags fit it and the platforms. An sdist counts as installing on every platform where its
  own `requires-python` admits the interpreter, and stays bundled until item 22. So a release gives
  way to an older one only when none of its files installs there: no wheel fits, and it has no sdist
  or its sdist's `requires-python` refuses the interpreter. A package no release of which has a file
  there fails naming the environment and the platforms: `for Python 3.12 on linux-riscv64`. A page's `requires-python` is kept per file, by URL, since a
  file installs only where its own admits the interpreter.
- **Interpreter tags follow pip's compatible tags, with one exception.** `pyX` and `pyXY` up to the
  series take no ABI, `cpXY` takes its own ABI or none, `abi3` takes `cpXY` from `XY` on, and `ppXY`
  takes PyPy alone, so `cp312` never takes a PyPy wheel. A free-threaded `cp313t` wheel counts as
  CPython 3.13's, which pip on the default build would not install: `--python` cannot name a
  free-threaded build, and leaving its wheels out would leave them out of every bundle. For the
  same reason PEP 803's `abi3t` takes `cpXY` from `XY` on, as `abi3` does. A macOS `fat3` wheel
  holds x86_64 and i386, as packaging spells it since it corrected `fat32`.
- **`--platform` keeps the wheels § 2.3 of the spec lists,** plain `linux_x86_64` and
  `linux_aarch64` with the glibc ones, and `android-<cpu>` keeps `android_*` wheels. A wheel whose
  name does not read is kept rather than guessed at. `win32` stays the shared name for every
  Windows architecture, so the wheel tag `win32` is reached as `win32-ia32`.
- **A raw wheel tag is a `--platform` value the PyPI plugin reads, carried as `PlatformFilter`'s
  `raw`.** `core` parses the shared vocabulary and names no ecosystem, so a plugin's `readsPlatform`
  claims the values `core` cannot read. A value no plugin claims is refused, naming the plugin's
  example through `EcosystemHelp.platformTag`, and so is a tag for an architecture PyPI does not
  know, so `linux_x64` is not taken for a tag that matches nothing. A tag reads as the machine it
  names, as pip running there would install: the same tag, or one of its family and architecture
  asking for no newer glibc, musl, macOS or Android API, and on macOS a universal wheel holding the
  architecture. pip's own `--platform` widens only `manylinux2010`, `manylinux2014` and macOS
  tags, which leaves a PEP 600 tag matching itself alone. An ecosystem that reads none of the values
  given narrows nothing, so in `packall esbuild pypi:numpy --platform manylinux_2_28_x86_64` npm
  keeps every binary, and a run with no package of the ecosystem that reads a value warns that it is
  not used, as it does for `--registry`.
- **PyPI's manifest options record `platforms`** as npm's do, from the same filter, so the merged
  block holds one value.
- **A package with no environment beside one with some is resolved for no one environment,** so a
  lockfile's package a spec also reaches keeps every file the lockfile's graph would.
- **`numpy` 2.2.6's first wheel's sidecar is recorded,** so a `pypib numpy` run against the fake
  index resolves. The tests show narrowing through `--json`: without the sdist, a run narrowed to one
  interpreter and one platform leaves one file, which the summary names as the package's `tarball`.
- **Against pypi.org on 2026-11-13,** `packall -e pypi numpy==2.2.6 --python 3.12 --platform
linux-x64` bundled 3 of numpy's 55 files: the manylinux and musllinux `cp312` x86-64 wheels and the
  sdist, 55 MB. `cryptography==45.0.7 --python 3.12 --platform manylinux_2_28_aarch64` kept its
  `cp37-abi3` and `cp311-abi3` manylinux aarch64 wheels and left out the musllinux ones.
- **The walk changed, so it was timed.** `react-scripts@5.0.1 --dry-run`, 1,348 packages from npmjs,
  took 50.4, 56.1 and 59.0 s on this item's walk and 50.0, 57.6 and 57.5 s on `next`'s, run
  alternately on 2026-11-13.

Three gaps are this item's own. A version's edges still come from the first file `metadataFiles`
names, which may be a wheel the bundle leaves out, until 16b hands it the environment. The warning
for a package whose files are all left out names the environments and not the platforms, since
`core` does not know them, though PyPI's selection makes that path a guard. A macOS 11 or later
wheel with a minor version, `macosx_14_2_arm64`, fits only a raw tag that names the same release.

**Item 16b settled how an environment gains a platform and how the default interpreters narrow.**

- **An environment carries a platform only under `--platform`,** as settled before 16a. Each
  platform PyPI reads, a shared target or a wheel platform tag, becomes an environment with each
  interpreter, `Python 3.12 on linux-x64`, newest interpreter first, then the shared targets in the order given and the wheel tags after them. A filter PyPI reads none of leaves one environment per interpreter. An environment
  narrows files to its own platform, and its markers know `sys_platform`, `platform_system`,
  `os_name` and `platform_machine` where every machine of that target gives one answer.
  `platform_machine` is left out for an OS alone, for 32-bit ARM and x86 Linux, which report several spellings, for a macOS universal tag, and on Windows, where it names the host's processor, so a 32-bit Python on 64-bit Windows reports `AMD64`. Android is `android` from Python 3.13 and
  `linux` before. A marker on what the environment does not tell stays undecided, so it is followed
  and optional, as item 15 has every platform marker. Since an environment's name carries its
  platform, a message naming it names the platform, which closes 16a's second gap. 16a's first gap closes with the wheel order below, but for a version with no wheel there.
- **The default narrows per version of a spec through `Ecosystem.settleEnvironments`,** which core
  calls once a root has been walked in every environment, once for each of its versions, handing it
  that version's closure in each environment as `EnvironmentClosure`s. It returns the environments
  to leave out with a reason each, as `LeftOutEnvironment`s, and by default none, so npm moves
  nothing. A version it would leave out of every one keeps them all, and core warns once for the
  root with every reason. Each version's closure comes from the environments kept for it, and
  `RootResolution.leftOut` lists those no version is kept in, with the first reason. The first
  draft settled for the whole spec, so under `--all-versions` one old release without a wheel
  dropped an interpreter for the newer ones that had them; YL chose per version on 2026-11-14,
  after a UX/DX review, with the alternatives of leaving it and of not narrowing a spec with
  several versions. After every root, a package records only the environments some root kept
  it in, and one no root kept leaves the bundle, with the warnings it raised and the reasons it gave
  other packages. `plan` does it, so a program gets the bundle `packall` gets.
- **PyPI's rule is the strict one.** Without `--python`, an interpreter is left out for a spec when,
  in one of its environments, a version of the spec's closure publishes a wheel whose ABI is not
  `none` or whose platform is not `any`, and none of its wheels installs there. Every platform
  environment of that interpreter goes with it. `--python all` names the interpreters, so it
  narrows nothing. The reason reads `numpy==2.2.6 publishes compiled wheels, and none for Python
3.14`, from the first environment found.
- **The run says which interpreters it left out for each spec,** after it resolves, as
  `numpy==2.2.6 is not bundled for Python 3.15, Python 3.14 (numpy==2.2.6 publishes compiled wheels,
and none for Python 3.15); name the interpreters with --python to keep one, or the platforms with
--platform to settle a marker on the platform.` `cli-core` builds the line from
  `RootResolution.leftOut` and the plugin's `EcosystemHelp.keepEnvironment`, prints it above the
  warnings, and leaves it out under `--quiet` and `--json`. YL chose a note over a warning and over
  silence on 2026-11-14.
- **A dependency the environment leaves undecided still counts.** Without `--platform`, a
  Windows-only dependency with an sdist and no wheel for an interpreter drops that interpreter on
  every platform. Counting only required edges would also exempt a marker such as
  `platform_python_implementation != 'PyPy'` on a plain `Python 3.15`, and a bundle could then fail
  offline building `cffi`. A missing interpreter is recorded and named; a failing install is not.
  So the rule stays, and `--platform` is the remedy the note and the guide name; settled with YL on
  2026-11-14.
- **The command to run again names no interpreter the default kept,** with no code of its own: the
  echo only repeats flags the user gave. A test pins it.
- **The manifest records what was kept and where it came from.** `Ecosystem.manifestOptions` takes
  the environments the run's roots of that ecosystem are bundled for, so PyPI writes the kept
  interpreters under `options.python` and `options.pythonFrom` as `--python` or `default`. Each
  root lists its own under `roots[].environments`, which `RootResolution.environments` carries.
  Both are absent for npm, so no conformance case moved.
- **`metadataFiles(manifest, environment)` reads, first, the wheels that install in the
  environment,** then the other wheels, then the sdists. A stricter order, the sdist before another
  interpreter's wheel, would download a whole sdist for each compiled package on an interpreter it
  has no wheel for, such as 3.15 in a default run, which the narrowing then leaves out. The wheel order was settled on 2026-11-13. A compiled package now reads one sidecar per interpreter it has wheels
  for, where it read one in all. Five more numpy 2.2.6 sidecars are recorded for the tests.
- **Against pypi.org on 2026-11-13,** `packall -e pypi numpy==2.2.6 --dry-run` resolved one package
  and printed `packall --ecosystem pypi numpy==2.2.6` to run again. `markupsafe==2.1.5 --layout
flat` kept Python 3.8 to 3.12, since it publishes no `cp313` wheel, bundled 51 of its files, and
  recorded `"python": ["3.12", "3.11", "3.10", "3.9", "3.8"]`, `"pythonFrom": "default"` and the
  five environments on its root. `click==8.1.7 --python 3.12` bundled colorama, which it needs on
  `platform_system == "Windows"`, under `--platform win32` and `--platform linux-x64,win32`, and
  without `--platform`, and left it out under `--platform linux-x64`. On 2026-11-14, `"numpy>=1.24,<1.27" --all-versions --dry-run` selected 13 versions and printed that the spec is not bundled for Python 3.15, 3.14 and 3.13, which no 1.24 to 1.26 release has wheels for.
- **The walk changed, so it was timed.** `react-scripts@5.0.1 --dry-run`, 1,350 packages from npmjs,
  took 54.7, 50.6 and 48.1 s on this item's walk and 53.0, 50.1 and 45.7 s on `next`'s, run
  alternately on 2026-11-13.

Nine gaps are this item's own. Where no wheel of a version installs in an environment, its edges come
from another wheel rather than the sdist that would be installed. Warnings a left-out walk raised stay when they name a
package that is kept. A reason given for a platform environment names the first one found, not each.
Progress counts packages a later settlement leaves out. Under `--platform` a run walks once per
interpreter and platform, so `--platform linux-x64,win32` doubles the walks of a default run. A warning without a package to name, such as an optional dependency skipped only in a left-out walk, stays. `roots[].environments` is the union over a spec's versions, so under `--all-versions` the manifest does not say which version is bundled for which interpreter, until manifest v2. The note names only the environments no version kept. In the manifest, `options.python` under `--python` lists the interpreters some spec was bundled for, not every one the flag named.

**Item 16c settled the size threshold for every ecosystem.**

- **What counts is a platform-specific file,** one `Ecosystem.filePlatforms(manifest, dist)` names
  a platform for. By default that is the version's `platformsOf`, so npm counts a package with an
  `os` or `cpu`. PyPI counts a wheel whose tags name a platform. A pure-Python wheel, an sdist and a
  package built for no platform are not counted, since naming platforms cannot make them smaller.
  npm's `filePlatforms` spells a Linux platform as each libc the package's `libc` allows: `linux-x64`
  for glibc, `linux-x64-musl` for musl, and both where it names neither or both, so a file counts
  under each platform `--platform` keeps it for. What a platform's narrowing would hold is
  worked out by walking from the roots: an edge leads to a kept package unless
  `Ecosystem.narrowsAlong` says narrowing leaves out the package it leads to and that package is
  built only for other platforms, and a kept package's file counts when it is built for the platform
  or `Ecosystem.staysOffPlatform` says it stays. npm narrows along optional edges and keeps a kept
  version's tarball; PyPI narrows along none and keeps no wheel off its platform, since it narrows
  a package's wheels rather than the package. A reason whose edge the parent's manifest does not declare, as a lockfile may pin, is an edge
  that does not narrow, and one whose parent cannot be found counts as a root. An alias is followed
  to the package it names, and a lockfile's optional root narrows as its planning narrows it.
  Every bundled file counts once, whichever versions and roots reach it.
- **`plan` and `planLocked` measure, so a program gets the decision `packall` gets.**
  `BundleOptions.platformThreshold` is in megabytes. Absent, the resolution is measured against
  `DEFAULT_PLATFORM_THRESHOLD`, 250, and nothing fails. Given, it is a limit, and `plan` fails with
  `PlatformThresholdError` when the files exceed it even at the least they can be. `0` measures
  nothing. `Resolution.platformFiles` holds the total, the part known exactly, the ecosystems
  counted at a bound, and, for each platform, what the bundle would hold with only it named. A file
  of `linux`, with no architecture, counts under `linux-x64`. A file of `linux-x64` counts under no
  `linux-x64-musl`, since a manylinux wheel is spelled without its libc.
- **A size comes from `PackageDist.size`, else `Ecosystem.sizeBound`, else `Registry.Service.size`.**
  PyPI's page gives `size`. npm's `sizeBound` is the tar archive, its unpacked size, 2 × 1,536 + 511 bytes of headers and
  padding per file and a 10,240-byte end, plus zlib's own bound on its fixed-code output, one byte
  in 8, 256 and 512 more and 4, and 1 KB of gzip frame. zlib measured at about one byte in 3,300 at its defaults
  and one in 25 at its smallest buffer on incompressible data, so a bound of 1 in 65,535 for stored
  blocks, as the first draft had, fell short, and so did one in eight alone, which left out each
  fixed block's framing. The registry is asked,
  through the optional `size`, only when the bounds cross the threshold or a file has neither, once
  per file and run, and a failure leaves the bound. npm asks with `Range: bytes=0-0` and reads
  `Content-Range`, or a whole answer's `Content-Length`, reading no more of the body than its first chunk. PyPI
  asks the same way for a file its page gives no size. The measurement is the `measure` phase, which the progress
  line names only when it asks. A size with an upper bound in it reads "up to", and one short of a
  file with no size reads "(some sizes unknown)". The refusal names only platforms whose every
  file has a size or a bound, and says none is known to fit when the smallest is a bound. A file two
  versions share keeps the platforms both name.
- **The browser runner does not probe npm.** `Transport.Service.readsEveryHeader` is false there,
  and the npm plugin passes it as `probeSizes`, so a page sends no request whose answer it cannot
  read. Its sizes are bounds, and its messages say "up to".
- **A limit is never applied to an upper bound.** When only bounds cross a given threshold, the run
  warns rather than refuses. YL chose this on 2026-11-14 over refusing on the
  bound, which would refuse a bundle that fits.
- **The question is the platform question, with sizes.** Without a threshold, over 250 MB, on a
  terminal that can ask, the run offers each platform with what the bundle would hold with it alone.
  Ctrl-C at it keeps every platform and the warning. It is asked under `--dry-run` too, as `--interactive`'s platform question was; YL chose that on
  2026-11-14. Under `--interactive` the two are one question. Nothing is asked once `--platform`
  names the platforms, under `--yes` or `--json`, or with fewer than two platforms. Selecting none or
  all keeps every platform, and narrowing plans again with those platforms and echoes them.
- **Where nothing can be asked, the run warns,** naming `--platform`, each ecosystem's
  `EcosystemHelp.narrowEnvironments` for the ecosystems with platform-specific files, PyPI's
  `name fewer interpreters with --python`, and `--platform-threshold 0`. It says why a size is a
  bound and how many files had none. No warning follows the question, or `--platform`.
- **The refusal names the platforms that fit alone,** the four largest and how many more, or the
  smallest when none fits, then `--platform`, the ecosystems' narrowings and raising the threshold.
  With one platform left, it names neither the platforms nor `--platform`. A negative threshold is
  refused before the run starts.
  `cli-core` adds the narrowings with `PlatformThresholdError.withNarrowings`. A given threshold is
  echoed in the command to run again, and the default never is.
- **`--json` gains `platformFiles` once the threshold is exceeded,** with the total, the part known,
  the ecosystems counted at a bound, the files with no size and each platform's share, so no
  conformance case moves.
  The warning joins `warnings`. `--platform-threshold` joins the share link's allow-list.
- **No conformance recording moved.** Every case's bounds stay under 250 MB, so no case asks a size.
- **Against npmjs and pypi.org on 2026-11-14,** `@anthropic-ai/claude-code --dry-run --yes` probed 8
  binaries and warned at 1.3 GB for 6 platforms. `--platform-threshold 400` refused, naming
  linux-arm64 (332 MB) and linux-x64 (331 MB) first, and exited 1. `--platform linux-x64` printed no
  warning. `esbuild --dry-run` probed its 26 binaries, whose bounds cross 250 MB, and found them
  under it. `-e pypi numpy==2.2.6 --dry-run --yes` warned at 714 MB for 8 platforms, naming
  `--python`. With `--python 3.12 --platform-threshold 100` it refused at 130 MB. The bound held
  over four tarballs measured on npmjs: `@esbuild/linux-x64`, `@next/swc-linux-x64-gnu`,
  `@rspack/binding-linux-x64-gnu` and `typescript`.
- **In the browser runner on 2026-11-14,** `esbuild@0.28.2 --verify --yes` bundled 115 MB and
  warned at up to 298 MB, counted from the first draft's bounds. `-e pypi numpy==2.2.6 --verify
--platform-threshold 100` refused at 714 MB from the sizes pypi.org gives, and
  `-e pypi markupsafe==2.1.5 --python 3.12 --platform linux-x64 --verify` bundled 79 KB.
- **The plan step changed, so it was timed.** `react-scripts@5.0.1 --dry-run`, 1,349 packages from
  npmjs, took 53.8, 53.8 and 47.4 s on this item and 53.1, 47.7 and 49.1 s on `next`'s, run
  alternately on 2026-11-14. This item probed 21 files there, TypeScript 7's 20 native binaries and
  `fsevents`, whose bounds come to about 560 MB, and found them under 250 MB.

These gaps are this item's own. The question offers platforms and not interpreters, which the spec's
`linux-x64 · cp312,cp313` row has, and marks no platform as this machine. A refusal under `--json`
is text on stderr, as every failure is, and carries no `platformFiles`. A `--platform` holding only another ecosystem's raw
values, such as a wheel tag, silences the warning and the question for npm too in a mixed run. A
question answered with every platform leaves the command to run again without a flag that says so,
so the next run asks or warns again. The browser runner counts every npm platform package
at its bound, which is about 2.7 to 3.3 times its tarball for a binary. A host that ignores `Range`
sends the start of a whole file before a probe stops reading it.

### Phase 4 — make it complete

| #   | Lands                                                                                                     |
| --- | --------------------------------------------------------------------------------------------------------- |
| 17  | Lock readers (`pylock.toml` first) and `--lockfile` for Python                                            |
| 18  | `requirements.txt`, PEP 621 `pyproject.toml`, `setup.cfg`; the text-file and named-file errors            |
| 19  | Layouts, `simple/` index, mixed-run nesting and per-spec names, `IMPORT.md` sections                      |
| 20  | Manifest v2, with the answering registry on a package another registry served, and the `--json` additions |
| 21  | The HTML index fallback                                                                                   |
| 22  | sdists, the build-backend warning, `--no-sdist`                                                           |

**Item 17 settled how PyPI reads a lock.** YL chose the scope on 2026-12-06: `pylock.toml` and
`uv.lock`, the two locks the release cannot ship without, in one merge request; a `pyproject.toml`
read only as far as finding its lock; and `requires-python` left to item 18. No Linear issue tracks it: YL-86 has no "Ecosystems #17"
among its sub-issues.

- **A lock is read by content, through `smol-toml`,** which has no dependencies and loads in a
  browser. A top-level `lock-version` is a `pylock.toml`; a numeric `version` beside `[[package]]`
  is a `uv.lock`; `[metadata]` beside `[[package]]` is a `poetry.lock` or a `pdm.lock`, refused by
  name; `[project]`, `[build-system]`, `[tool]` or `[dependency-groups]` is a `pyproject.toml`. A
  `.toml` or `.lock` file that is not TOML fails as invalid, and any other file is unrecognised.
- **A `pylock.toml`'s every package an index serves is a root,** with its `marker`, since PEP 751
  need not say which packages the project asked for. Its `dependencies`, where given, become edges.
  A package from `vcs`, `directory` or `archive`, or with no `version`, is a warning. A
  `lock-version` other than `1.x` is refused.
- **A `uv.lock`'s roots are the dependencies of its workspace members,** the projects
  `[manifest].members` names, or without a `[manifest]` the project at the lock's own path, with
  each extra, and each development group unless `--prod` is given. The groups
  `[manifest.dependency-groups]` records for a workspace root that is not a project are roots too,
  unless `--prod` is given or the lock is scoped to a member. A path project only a group asks for is
  followed through that group, so `--prod` leaves it out, as `uv export --no-dev` does.
  A dependency on another project on disk is followed through to that project's dependencies, so a
  member's dependency on a sibling member bundles the sibling's, under the marker of the edge to it
  and once for each of its extras asked for. A project from `git`, `url` or `path` is a warning and
  followed through the same way, so its dependencies an index serves are bundled. A registry project's edges are its
  dependencies and those of each extra that what the roots reach asks of it, so an extra only another
  member asks for is not followed. A dependency the lock does
  not pin is `incomplete`. A dependency's `source`, which uv writes when the lock holds two projects
  of one name, picks between them. Walking up to a workspace root's lock scopes the roots to the
  member at the importer path, and a lock with no member there does not cover the manifest. The
  lock's `packages`, and the gaps, warnings and unbundled projects reading them found, are those
  the roots reach, so another member's gap does not fail this one. A workspace root's group
  requirement records a specifier, not a version: it pins each version the specifier admits, under
  that version's `resolution-markers`. Where `[manifest].overrides` names the project, each override
  replaces the requirement's specifier. Where a version installs is still its `resolution-markers`,
  not the override's marker, since uv installs the pin wherever the lock resolved it. An override for an environment the lock
  did not resolve pins nothing and is not missing while another override is pinned. A lock that pins none is `incomplete` unless the requirement has a marker, and the
  extras it asks for are followed. One version of a project from two indexes is refused, since the run reads one.
- **Each path through a project on disk is followed,** a cycle ending where a path meets a list it
  already holds, and edges to one package along several paths merge into one: its marker is either
  path's, it is optional only if every path is, and it asks for every extra any path asks for. A
  `pylock.toml`'s entries of one version, which PEP 751 allows with different markers, share one
  package and the dependencies of all of them, each edge under the marker of the entry it leaves
  and of the one it reaches; a dependency's own `marker` picks between entries of one name.
- **The drift check in `core` reads what the run reaches,** the roots `followsEdge` keeps and what
  they reach through the edges it follows, where it read every package the file pins. A declared
  dependency the lock pins only under a marker no environment of the run holds, or only for another
  member, fails.
- **`LockedTree.unbundled` holds the edges to projects no index serves that the roots reach,** a
  member or a `git` project in a `uv.lock` and every `vcs`, `directory` or `archive` package in a
  `pylock.toml`, each with the package it leaves, if any. The drift check counts one as pinned where
  the run reaches that package and follows the edge, so a member that inherits `{ workspace = true }` from the
  root's `[tool.uv.sources]`, which its own `pyproject.toml` does not show, has not drifted.
- **A lock's graph, resolved for no one environment, installs in each environment the run resolves
  for.** `core` still walks it once with `undefined`. PyPI's `followsEdge` follows an edge whose
  marker can hold in one of its environments, and `bundledFiles` keeps a file that installs in one,
  so `--python 3.12 --platform linux-x64` drops a `uv.lock`'s numpy fork for Python 3.10 and every
  wheel but 3.12's on Linux. The test of `bundledFiles` for `[undefined]` under `--python 3.12`
  moved with it. Without `--python`, the environments are every interpreter from 3.8 to 3.15.
- **`--file pyproject.toml` bundles only through its lock.** It reads as a manifest with no specs,
  and cli-core fails such a manifest when `--lockfile detect` finds no lock, when the lock it finds
  does not cover the manifest, or under `--lockfile off`, and neither the question nor a refusal
  offers resolving ranges fresh. The names in `[project].dependencies` with no marker, no direct
  reference and no `[tool.uv.sources]` entry are its `required`, so a lock missing one fails as a
  `package.json` does, saying the manifest declares it. Its kind is `InputFileKind.PackageJson` until item 18 reads manifests.
  `LockedResolveOptions.resolvesFresh` is true only for a manifest that names specs, so for it, and
  for a lockfile passed with `--file`, neither the incomplete-lock error nor the out-of-date error
  suggests `--lockfile off`; nor does the refusal of a `--lockfile` path that is not a lock. A lock
  that fails to read above such a manifest fails with its own error, not as one that does not cover
  it.
- **`PypiEcosystem.lockfiles` is `pylock.toml`, then `uv.lock`,** and `--lockfile` takes `pylock`
  and `uv`. Both beside a manifest are refused, naming each. The refusal of a `--lockfile` path that
  is not a lock names the default ecosystem's lockfiles, which removes one of the four npm-isms
  item 6i listed.
- **`LockedTree.refresh` is the sentence a `LockfileIncompleteError` prints,** so a `uv.lock` says
  to run `uv lock` and a `pylock.toml` names the tool in its `created-by`. Without it, `core` says
  to run `<format> install`, as before.
- **No conformance recording moved,** and the walk in `core` did not change, so nothing was timed.
- **Against pypi.org on 2026-12-06,** a uv 0.13.13 workspace whose member depends on
  `requests[socks]==2.32.3`, `numpy>=1.26` and `colorama` on Windows, with an extra and a dev group,
  locked 21 packages with three numpy versions. `pypib --file packages/app/pyproject.toml --python
3.12 --platform linux-x64` found the root `uv.lock`, scoped it to the member, and bundled 13
  packages, 69 MB, without colorama, the 3.10 and 3.11 backports or the older numpys. The same lock
  with no flags resolved 19 packages, every numpy among them. `uv export --format pylock.toml` of
  it, run with `--python 3.12 --platform linux-x64`, resolved 12 packages in 2 s and warned that the
  member, pinned from a directory, was not bundled.

These gaps are this item's own. `--lockfile detect` finds `pylock.toml` and not a named
`pylock.<name>.toml`, which `--file` and a `--lockfile` path still read. `--prod` leaves a
`pylock.toml` whole: its development groups are markers on `dependency_groups`, which no
environment decides. A `pylock.toml` names every package as a root, so `per-spec` writes one
artifact per package. A lock's index is not read; the run's `--registry` decides. A lock's
version is matched to an index's spelling of it exactly. `poetry.lock`, `pdm.lock` and
`Pipfile.lock` are cuttable and unread, and `Pipfile.lock` still reads as no file PyPI knows.
`requires-python` does not narrow the default interpreters, which item 18 takes for every input.
An edge uv marks with a conflict, `extra == 'extra-3-app-cpu'`, is never followed, since a lock's
graph is walked with no extras, so a project with `[tool.uv] conflicts` loses those packages without
a warning; the guide says so. The interactive question names a Python lock's tool as having installed it: "the exact
versions pylock installed".

**Item 18 settled its scope on 2026-12-10.** YL chose `requirements.txt` and the PEP 621
`pyproject.toml`, with the text-file and named-file errors, in one merge request. `setup.cfg` is
cut to YL-184, which may land after the ecosystems release. No Linear issue tracks the item
itself.

- **A `requirements.txt` follows `-r` and `-c`,** each relative to the file that names it, and
  stops where an include comes back to a file already read. `-r` adds its lines. `-c` narrows the
  versions of every package the walk reaches that it names, not only the roots. `readInputFile`
  gains a way to read a file beside the one given, so the seam changes.
- **A `requirements.txt` whose every requirement is `==` with `--hash=` reads as a lock.** Each
  line is a pinned package and a root, with its marker, as a `pylock.toml`'s are. Nothing is
  resolved, and each file is checked against the hashes its line lists. One line without both
  makes the whole file a manifest, whose lines resolve as specs.
- **A requirements file's index lines are warnings.** `--index-url`, `--extra-index-url` and
  `--find-links` are named and not followed, since `--registry` decides, as with a lock's index.
  `-e` and a direct reference are named as entries no index serves.
- **A `pyproject.toml` with no lock resolves its ranges,** as a `package.json` does. Its roots
  are `[project].dependencies`, every extra in `[project.optional-dependencies]`, every group in
  `[dependency-groups]` unless `--prod` is given, and `[build-system].requires`, so the project
  builds offline. `--prod` keeps the build requirements.
- **`requires-python` narrows the default interpreters** for a `pyproject.toml`, a `pylock.toml`
  and a `uv.lock`. `--python` still overrides it, and the narrowing by compiled wheels still
  applies within it. `.python-version`, step 1 of § 2.2 of the spec, stays a gap.
- **A file's roots are still settled one at a time.** Two roots that need one project can bundle
  two of its versions, where pip installs one. Extra versions do not stop an offline install, and
  the walk change that would settle roots together belongs to an item of its own.
- **A file's includes reach the ecosystem through `core`.** `Ecosystem.includedFiles` names the
  files `-r` and `-c` lines include, and `readInputFile` reads each once, the file itself among
  them, before the reader finds them by the path as written through `InputFileOptions.included`.
  So an ecosystem's reader stays a pure function of text, and each host's `FileSystem` supplies the
  includes. `readInputFile` now requires `Path`.
- **What a file says that only its ecosystem reads travels as `InputFileResult.settings`.** PyPI's
  are a `PypiFileSettings`, which its plugin tells from any other value with `instanceof` and spreads
  into `PypiEcosystemOptions`: `requiresPython`, `constraints` and `hashes`. `cli-core` takes the
  file's settings, then its lockfile's, and hands them to the default plugin's `ecosystem` and
  `backend` as `PluginRun.fileSettings`; the plugin takes each option from the first that sets it.
  A constraint joins a specifier or a bare name in `selectVersions` where its marker holds. One
  whose marker only a platform decides applies only under a `--platform` naming that platform, and
  the run warns of it otherwise. A hash list narrows `bundledFiles` to files with a published hash
  it matches, and `Ecosystem.filesRefused` lets `core` fail with `FilesRefusedError` when that
  leaves none, rather than bundling every file.
- **`InputFileKind.PackageJson` is `InputFileKind.Manifest`,** value `"manifest"`, and
  `InputFileResult.lockable: false` keeps a requirements file out of lockfile detection.
- **Content decides, in this order:** JSON, refused by name as a `Pipfile.lock` and otherwise
  unrecognised; TOML, a lock, a `pyproject.toml` or a `Pipfile`; then text, Python code refused by
  name and anything else read as requirements. A text file none of whose lines reads is
  unrecognised, and one with some is invalid, naming the first line that is not.
- **`packall --file` names PyPI where npm cannot read the file and PyPI can,** by asking the
  command's other ecosystems to read it. Only "unrecognised" counts as not reading, so a file PyPI
  refuses by name gets the hint too. `npmb` has no other ecosystem and names `--spec-file` alone.
- **A hash-pinned lock's format is `requirements`,** and its summary line reads
  `(requirements, lockfileVersion --hash)`.

These gaps are this item's own. A constraint with a marker is not checked against a hash pin, and
the run warns of one that excludes a pin. A line's version is matched to the index's spelling exactly, as a lock's is. A
lock of hashed requirements has no edges, so `per-spec` writes one artifact per line. Environment
variables in a requirements file are not expanded. `.python-version` is unread. A
`[tool.uv.sources]` entry that names an index is bundled from `--registry`, as a lock's index is.
A spec list given to `packall --file` can draw the PyPI hint when every line reads as a
requirement.

**Item 19 settled how a bundle is laid out.** No Linear issue tracks it.

- **PyPI's tree is a PEP 503 `simple/` index.** `treePath` places a file at
  `simple/<normalized-name>/<file>`, under the name the index served it as, and
  `Ecosystem.indexFiles(manifests)`, empty by default, writes the root page and a page for each
  project. Every link is relative and carries the file's sha256, or else the strongest other digest
  pip reads, where the index published one, and its `requires-python`. pip ignores a fragment
  naming any other algorithm. The guide runs pip with `PIP_CONFIG_FILE` set to the null device and
  `--isolated`, so an extra index the machine is configured with is never asked. `flat` writes no index.
- **`core` nests a tree by ecosystem exactly when it holds more than one,** through
  `nestsByEcosystem`. `dir`, `single` and `flat` put each ecosystem's files under its id, the
  default's included, and the manifest records the nested paths. A `per-spec` archive holds one
  root's closure, which is one ecosystem's, so it does not nest. Downloads are staged under each
  ecosystem's id in a mixed run whatever the layout, so two ecosystems serving one file name never
  share a staging path.
- **A `per-spec` archive is named for its root as printed,** with `+` for the `:` after an id:
  `pypi+requests==2.32.3.tgz`. The prefix follows the print rule, so `packall
pypi:requests==2.32.3` names it so, and `pypib` writes `requests==2.32.3.tgz`. The archive-name
  and flat-name collision checks run over the new names before anything is downloaded.
- **`Ecosystem.importGuide` takes the directory its files sit in,** and writes its commands
  against it. In a nested guide `core` opens each section's contents with the directory and puts
  its instructions beneath a heading naming it, with their headings one level down.
- **A mixed run's `--dry-run` lists what it would write at the top of `--out`,** from
  `outputEntries`, which a test holds to what the run then writes. A single-ecosystem dry run
  prints as it did, and `--json` gains nothing until item 20.

These gaps are this item's own. The guide does not say how to upload files into a PyPI
repository such as Artifactory. A `dir` run into an `--out` that already holds a PyPI bundle
replaces each project page it writes, so a version the earlier run wrote stays on disk and leaves
the page; `--force` or the prompt already guards the manifest and the guide beside it. The index
does not mark a yanked version.

**Item 21 settled how the backend reads an index that serves HTML.**

- **The backend asks for JSON first and reads HTML where the index answers with it.** It sends
  the `Accept` the spec's own client sends,
  `application/vnd.pypi.simple.v1+json, application/vnd.pypi.simple.v1+html;q=0.2, text/html;q=0.01`,
  and reads the answer by its `Content-Type`: `v1+json` as PEP 691, `v1+html` and its alias
  `text/html` as PEP 503, and any other type is refused, naming it. On 2026-12-11 pypi.org answered
  that `Accept` with `v1+json`, `v1+html` alone with `v1+html`, and `text/html` alone with
  `text/html`. The value is 96 bytes with no byte the Fetch standard calls CORS-unsafe, so a page
  still asks for a project without a preflight, and a test holds the backend to both.
- **An HTML page becomes the JSON page that lists the same files, and `parseProjectPage` reads
  it,** so versions, spellings, yanked versions, `requires-python`, sidecars and file names follow
  one path. An anchor with an `href` is a file, named by its URL's last segment, percent-decoded,
  as pip and uv name it, not by the anchor's text, which the spec requires to match. Its URL is read
  against the first `<base href>`, or else the URL that answered, so a redirect moves relative links
  with the page. The fragment leaves the URL and becomes the file's hash where it names an algorithm
  `hashlib` guarantees and a hex digest, so `#egg=` is not one. `data-requires-python`,
  `data-yanked`, with a reason or without, and `data-core-metadata`, or `data-dist-info-metadata`
  where it is absent, become their JSON keys. A `data-core-metadata` with no hash reports a sidecar
  with no digests, and `false` reports none. The `pypi:repository-version` meta tag is the page's API
  version, 1.0 without one, and a major other than 1 is refused, as JSON's is.
- **Missing, empty and unreadable stay three answers.** A 404 is `PackageNotFoundError` in either
  format. A page with no anchor to a file of the project is a project with no versions. A body that
  holds no HTML element, empty or plain text, is "not a PEP 503 project page".
- **The parser is the package's own, with no dependency,** so the main entry stays browser-safe and
  the bundle carries no HTML library. It finds start tags as an HTML parser does: comments, doctypes
  and end tags are skipped, and so is the text of `script`, `style`, `textarea` and `title`; names
  are read in any case, a repeated attribute keeps its first value, and a value may be quoted either
  way or bare. It decodes numeric references and `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;` and
  `&nbsp;`, and leaves any other named reference as written.
- **An HTML page gives no size, so the size probe answers for it.** `size` asks the file's host with
  `bytes=0-0`, as item 16c's probe does for a JSON page without `size`. A wheel without a sidecar
  now asks for its size the same way before its first ranged read, so that read asks for no more
  than the file holds. That closes item 12's gap on Node and on any host that exposes
  `Content-Range`: requests' 64,928-byte wheel, which got 416, is read in two requests. The size is
  kept, so measuring the threshold does not ask again.
- **The fixture is pypi.org's own HTML page for requests,** recorded on 2026-12-11 by
  `record-index.mjs` for a project marked `"html": true` in `projects.json`, trimmed to the anchors
  of 2.32.3 and otherwise byte for byte. A test reads it to the same versions, files, digests,
  `requires-python` and sidecars as the JSON page, without sizes, and another reads back the
  `simple/` page item 19 writes, at the URL it would be served from. The fake index serves an HTML
  project as `v1+html`, or as `text/html` to a request that names only that, and 406 otherwise.
- **No conformance recording moved,** and the walk did not change, so nothing was timed.

Two things were not observed. No private index was reached: m.devpi.net, the public devpi,
answered 402 on 2026-12-11, and `releases.jfrog.io` serves no public PyPI repository, so whether
devpi and Artifactory serve PEP 691 JSON, and expose `Content-Range` to a page, stays open in § 8.
The backend needs neither: it reads either format, and a size it cannot read is unknown. No
browser was run. In one, an HTML index works as far as its CORS headers allow. The page needs
`access-control-allow-origin`. The size probe's `bytes=0-0` is a CORS-safelisted `Range`, so it
sends no preflight; a wheel's suffix read, `bytes=-65557`, is not, and needs a preflight the host
allows. Either answer is usable only where the host exposes `Content-Range`. Where it does not, a
206 names no range, so the size is unknown, the suffix read goes on without one, and a small wheel
without a sidecar is read from its sdist, as before; a test holds that path. A browser that rejects
a request outright takes the transport's failure path instead.

These gaps are this item's own. An anchor's text is not checked against its URL. A repository
version newer than 1.x's last minor is not warned of, as the spec asks, in either format. A login
page an index serves as `text/html` with a 200 reads as a project with no versions, as pip reads
it. A named reference other than the six is left undecoded. A wheel without a sidecar on a page
without sizes costs one request more. The contents of a `<template>`, which HTML keeps out of the
document, are read as if they were in it, so a `<base>` or an anchor inside one counts. PEP 708's tracks and alternate locations, PEP 740's
provenance and PEP 792's project status are read in neither format.

**Item 22 settled when a bundle holds an sdist, and what it says about one.**

- **A bundle holds a release's wheels for each environment, and its sdist only where none of
  them serves CPython there.** `bundledFiles` picks per environment: the wheels that install,
  and the first sdist that does where no such wheel installs on CPython. An environment that is
  not `cp`-only is CPython by default, as pip is, so a PyPy wheel keeps the sdist for a plain
  `Python 3.10`. Only `.tar.gz`, `.zip` and the other archives pip builds from count as sdists, so
  an `.egg` or `.exe` is no longer bundled. A lock's package picks for each environment whose
  edges reach it: core's locked walk follows the lock once more in each environment, so a marker
  that leaves a package out of one also leaves it out of the files picked there. A package no one
  environment reaches, though each edge to it holds somewhere, is not bundled. A package a spec
  beside the lock also reaches gains only the environments the spec settles on, not every one its
  walk tried. A hash-pinned
  version picks, in each environment, among the files the lines whose markers hold there accept,
  and `builtFiles` reads the same choice. Version selection, `metadataFiles` and `settleEnvironments` did not change,
  so the walk and the interpreters kept are what they were.
- **Each sdist kept is a warning naming its package, the environments it is for, and its
  `[build-system].requires`.** Two seam members and a backend operation carry it.
  `Ecosystem.builtFiles` names each kept file that is built where it installs, with its
  environments; core asks the backend's optional `Registry.Service.buildRequirements` for each,
  concurrently and after `bundledFiles`, and words the warning with `Ecosystem.builtFileWarning`.
  A failure to ask, or a backend without the operation, is an `Unknown` answer whose first line
  the warning carries. PyPI's backend downloads the sdist, checks it against the page's digest and
  reads the `pyproject.toml` at its top. An sdist the walk downloaded for its `PKG-INFO` is read
  then, so it is not downloaded twice for this. No `pyproject.toml`, or one without
  `[build-system]`, is `setuptools>=40.8.0`, what pip builds with then; a table without
  `requires`, TOML that does not parse, or an archive that does not read is `Unknown`, saying why.
  The requirements are printed as written, each quoted, markers included. None is resolved or
  bundled, and no build backend runs.
- **`--no-sdist`, PyPI's own boolean flag `sdist`, default on, fails a version no wheel serves
  in an environment it is bundled for, whether or not an sdist would.** `Ecosystem.filesMissing` gives the reason, and core fails with `FilesMissingError`,
  `<package> cannot be bundled: …`, naming the environments and the sdist and suggesting
  `--python`, `--platform` or dropping the flag. It is asked for every package after
  `bundledFiles`, and before core's fallback to every file, so a release with no wheel, or a
  lock's version none of whose files installs on an interpreter, fails rather than falling back.
  Without the flag, that fallback and its warning are unchanged. A release with no wheel says so. Selection is unchanged under the
  flag, so it never moves a spec to an older release with wheels. The browser runner maps the
  error to `input`. The manifest records `options.sdist`, the command to run again repeats
  `--no-sdist`, and a shared link carries it.
- **Bundles moved.** `requests==2.32.3` no longer holds its sdist beside its pure-Python wheel,
  and the tests' `numpy==2.2.6` without `--python` holds the four macOS wheels they serve and no
  sdist. `--python 3.12,3.14` adds numpy's sdist for 3.14, with a warning. No conformance recording moved: npm
  keeps every file and names no built file.

These gaps are this item's own. A run reads each kept sdist's build requirements under
`--dry-run` too, which downloads it, and a real run downloads it again. A PyPy install with only
CPython wheels for its series gets no sdist, since the environment counts as CPython. A lock run
without `--python` resolves for every interpreter from 3.8 to 3.15, so a compiled package with no
wheel for the newest warns, and fails under `--no-sdist`, until `--python` names the interpreters.
Build requirements are not evaluated against the environment's markers, and a build backend's
own dynamic requirements, which PEP 517 asks it for at build time, are not known.

### Phase 5 — surface, a release blocker

| #   | Lands                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 23  | `/run`: `pypib`, share-link allow-list, soft-disable, long aliases, attachments                                                                |
| 23b | `--log-level` and `--quiet` govern everything the CLI prints                                                                                   |
| 24  | Docs, READMEs, the "two names" sites; fold these notes into the permanent ones                                                                 |
| 25  | `--experimental` and `--experimental-strict` in `cli-core`; `packall` gates PyPI; `pypib`'s notice; `experimental` in `--json`; the docs badge |
| 26  | The blog route, the migration guide from 0.5, the release announcement                                                                         |

**Item 23 settled what `/run` does with PyPI.**

- **`pypib` is registered in the runner beside `packall` and `npmb`,** from
  `@packall/pypi/command`, and reaches PyPI through `pypiPlugin` and the page's `Transport`, as
  `packall -e pypi` does. A test runs both against one stubbed Simple API and finds the same
  requests and the same files. The welcome lists it and suggests
  `pypib requests==2.32.3 --dry-run`. The privacy page names it among the commands a counted run
  can name.
- **Which ecosystems a command bundles from is decided in one place.** `usedEcosystems` in
  `cli-core` takes the ecosystem each spec names, `--ecosystem` or a fixed command's own for the
  rest, and adds the default for a lockfile or an empty run. `run` builds its backends from it.
  A spec's prefix is read by `prefixedEcosystemId`, the rule `splitEcosystemPrefix` follows, so
  the form reads `pypi:requests` without an `Ecosystem` to hand. The form counts `--file` as a
  spec of the default ecosystem, and with a `--spec-file` it cannot tell, so it dims nothing.
- **A flag one ecosystem owns is soft-disabled while the command bundles nothing from it.** Its
  row is tagged with the ecosystem's id and dims, and the control stays usable, so `--python` can
  be set before the PyPI spec is typed. The value stays in the form, the command and the link,
  where the CLI accepts it and does nothing. A `dependsOn` flag is still disabled outright.
- **The share-link allow-list needed nothing new.** `ecosystem`, `spec-file`, `python`,
  `platform-threshold` and `no-sdist` already travelled, and `spec`, `registry` and
  `registry-fallback` were already withheld. A link with an npm command reads as before, and one
  carrying a soft-disabled flag round-trips.
- **Long aliases already rendered with two dashes,** through `formatAlias`, in the form and the
  docs: `--spec-file, --specs-file`.
- **Attachments needed nothing new for PyPI's input files.** The file controls take any file and
  read it in the page under its own name, and `--file` reads `pyproject.toml`, a requirements file,
  `pylock.toml` and `uv.lock` by content through the page's filesystem. `--lockfile` offers the
  modes of the ecosystem `--file` belongs to: `pylock` and `uv` under `--ecosystem pypi`. Another
  ecosystem's mode left set shows as a path, which is what the CLI reads it as.
- **What ran, on 2026-12-11,** in a local Chromium against the production build:
  `pypib requests==2.32.3 --layout flat --yes` resolved nine packages from pypi.org and wrote
  179 wheels with no warnings, and `packall -e pypi` with the same spec wrote the same 181 files.
  The form dimmed `--python` and `--sdist` for `react`, and npm's flags under `--ecosystem pypi`.

Two gaps are this item's own. FR-W6's `pip.conf` and `.netrc`, and NFR-5's `Redacted` set for
them, wait on the backend: PyPI reads neither, and refuses an index URL with credentials, so the
runner has nothing to attach them to and no auth or discovery was added for it. The `next`
preview, YL-126's measure of done, was not run, since it sits behind Vercel's login; Firefox and
Safari were not tried.

**Item 23b starts with a question.** Effect's CLI adds `--log-level` to every command and applies
it to whatever goes through Effect's logger. packall prints its warnings, progress and summary
through the `Tty` service, which the flag does not reach. Before any handling of its own, the item
checks whether Effect's logger or `Console` can carry that output and be swapped for the browser
runner. It lands late, once the warnings the ecosystems add are known.

### The release

**The ecosystems release ships once Phases 1 to 5 are complete, as one `latest` minor with PyPI
experimental.** Its number is whichever minor comes next on `main` when it ships.
Nothing publishes from `next` before it. A release branch cut from `next` takes
`changeset pre exit` and the version commit, and merges into `main` directly, so the version commit
never lands on `next`, where `release` runs on every push. Then the announcement.

**A cuttable item may land after the ecosystems release, behind the same flag, and every one lands
before PyPI graduates.** If one runs late, the release ships without it.

- **Cuttable:** the `simple/` index (flat + `--find-links` covers pip, uv and pdm; an index-only
  client such as Poetry waits for it), `setup.cfg`, the locks past `pylock.toml` and `uv.lock`,
  the ranged ZIP read (fall back to a full download).
- **Not cuttable:** the size threshold, conflict reporting, wheel filenames verbatim, integrity
  verification, the sdist warning, qualified keys, and mixed-run nesting.

**PyPI graduates in a later release,** once every cuttable item has landed, no correctness bug
against PyPI is open, and the ecosystems release has been in use for a few weeks. Graduating takes
`pypi` out of `packall`'s experimental list, drops `pypib`'s notice and the badges, and comes with
the second announcement.

---

## 8. To verify while building

| Question                                                                                                                                                              | When             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Do private indexes expose `Content-Range` to a page (size probing in `/run`)?                                                                                         | item 21          |
| Do devpi and Artifactory serve PEP 691 JSON?                                                                                                                          | item 21          |
| A Node 22 CI job, so the lower `engines` bound is tested                                                                                                              | item 7 follow-up |
| Does `effect/Graph` hold the resolution more simply than the package list, with the same `tree`? A throwaway branch answers it and reports its timings beside today's | before item 6d   |
| The catch-all's spelling: `*=` needs quoting in zsh and `all=` does not; both may be accepted                                                                         | item 6g          |

**Whether private indexes expose `Content-Range` to a page, and whether devpi and Artifactory serve
PEP 691 JSON, is not answered.** Item 21 reached neither: the public devpi answered 402 and no
public Artifactory PyPI repository was found. The backend reads JSON or HTML, and counts a size it
cannot read as unknown, so neither answer blocks a run. § 7 under item 21 has what was tried.

**Whether the size probe covers npm platform packages is answered: it does, from `Content-Range`, and only where their bounds cross the threshold.** § 7 under item 16c has the measurements.

**Whether `@renovatebot/pep440` handles prereleases, local versions, `===`, `==1.*` and `~=` as PEP
440 says is answered: it reads and orders them correctly and matches several wrongly.** § 7 under
item 13 has the table.

**The catch-all's spelling is answered: `*=` and `all=` are both read.** `*=` is the spelling the
spec's tables use and the one a warning prints. zsh stops an unquoted `*=<url>` with "no matches
found", so `all=` is the same entry with nothing to quote. A scope starts with `@`, so neither
name can be one. A `--dry-run` echoes each entry as it was typed, in quotes.

**The `effect/Graph` question is answered: the package list stays.** A prototype before item 6d
held the range walk in a `Graph`, kept `tree` in every conformance case, and timed the same as the
list on a 1,497-package closure. It was not simpler. `Graph` finds a node by index only, so it
needed a key-to-index map and an edge set beside it. Recording the same reasons still took one walk
per root version. A lockfile's pinned edges and a spec's resolved edges can leave one package in
different directions, so one graph keyed by package cannot give both closures.
