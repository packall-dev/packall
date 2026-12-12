# PyPI Support — Design Spec

**Status:** draft. Decisions 1 to 17 settled 2026-09-14, superseding the 2026-09-12 set, 18 to
23 on 2026-10-03, and 24 to 26 on 2026-10-25, which also amended 17. Phase 2 is landing on
`next`. **Destination:** feeds `notes/requirements.md`, `notes/decisions.md` and
`notes/traps.md`; the companion [plan](pypi-plan.md) says which text lands where, and in what
order the work ships.

This spec adds a second ecosystem to `packall`, PyPI first, with the seam built so later
ecosystems (`maven`, `nuget`, `hex`, `apk`) follow without a change to `core`.

## Settled

| #   | Decision                                                                                                                                                               | §     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 1   | PyPI is spoken over the Simple API, JSON first and HTML as the fallback. No `pip` or `uv` subprocess                                                                   | 0     |
| 2   | `packall` takes `-e, --ecosystem` (default `npm`) and is the only command that mixes ecosystems in one run                                                             | 1     |
| 3   | `npmb` and `pypib` fix their ecosystem: no `--ecosystem` flag, and a prefix naming another ecosystem is an error                                                       | 1     |
| 4   | Unprefixed specs and `--file` both follow `--ecosystem`. Neither a file's name nor its content switches the ecosystem                                                  | 1     |
| 5   | A package prints with its ecosystem prefix only when that ecosystem is not the run's default. Each ecosystem formats its own name and version                          | 1     |
| 6   | Printed commands use the program name that was typed; `--dry-run` also prints the `packall` equivalent                                                                 | 1     |
| 7   | PyPI specs are PEP 508 only. `@` is not a version pin                                                                                                                  | 1     |
| 8   | One resolution per interpreter, unioned. Per edge, the best match; per name, also the best version satisfying every edge. A conflict only when none exists             | 5     |
| 9   | `--python` defaults to `.python-version`, then `requires-python`, then every interpreter with published wheels                                                         | 2     |
| 10  | The size threshold applies to every ecosystem: omitted, it asks or warns; passed, it is a hard limit                                                                   | 3     |
| 11  | One `--file` per run. Spec lists move to a repeatable `--spec-file`; specs resolve independently of the file and its lockfile                                          | 6     |
| 12  | `--lockfile detect` follows the npm rule for Python locks: walk up, use one, refuse several                                                                            | 6     |
| 13  | Internal keys always carry the ecosystem; the API exposes ecosystem, bare name, version and raw spec as fields                                                         | 7     |
| 14  | No `--ecosystem-layout` flag. A run nests its output by ecosystem exactly when it holds more than one                                                                  | 7     |
| 15  | An ecosystem never knows whether the run is mixed. Prefixing, nesting, merging and `IMPORT.md` belong to `core`                                                        | 10    |
| 16  | Phase 1 builds the seam the prefix grammar and `--file` need, then moves the rules npm already has in `core` behind it. PyPI's implementation shapes the rest          | 10    |
| 17  | The ecosystems work lands on a `next` branch that publishes nothing, and ships in one `latest` minor release once Phases 1 to 5 are complete                           | 12    |
| 18  | `core` names no ecosystem and holds no ecosystem's rules. A rule two ecosystems answer differently is a method on the seam                                             | 10    |
| 19  | `core` walks the graph and the ecosystem answers at each node. Edges and manifests carry metadata only their ecosystem reads                                           | 10    |
| 20  | A flag one ecosystem owns reaches it as its own option. `--platform` is read once and handed to every ecosystem in the run                                             | 2, 10 |
| 21  | A command is built from a list of ecosystem plugins: one for a fixed command, several for a mixed one                                                                  | 10    |
| 22  | `--registry` is repeatable and takes the spec prefix. A package asks its most specific registry, and a bare value replaces only the default                            | 9     |
| 23  | A second registry is asked only under `--registry-fallback` and only on "not found". Versions are never merged across registries                                       | 9     |
| 24  | PyPI ships experimental. `packall` bundles from PyPI only under `--experimental pypi`; `pypib` runs without it and prints a notice                                     | 1     |
| 25  | `--experimental` is repeatable and knows only the features that are experimental now. Any other name warns, and `--experimental-strict` makes it an error              | 1     |
| 26  | A cuttable item may land after the ecosystems release and before PyPI graduates. PyPI graduates with no open correctness bug and a few weeks of use after that release | 12    |

The breaking changes this design carries, each approved, are listed in § 12.

---

## 0. Position — the protocol is spoken directly

`Registry` is the seam the engine is written against (NFR-1), which is what lets `apps/web` run
the real CLI in a tab. PyPI is spoken the way `npm` speaks the npm protocol: over the
**Simple API** (PEP 503 HTML, PEP 691 JSON).

**Not a subprocess.** Invoking `pip` or `uv` would close FR-W2 and FR-W3 (the CLI in a browser),
break NFR-2 (no `node:` or `process` on a main entry), and leave the terminal path working only
on machines that already have Python.

**Not `https://pypi.org/pypi/<name>/<version>/json`.** That endpoint is specific to pypi.org.
Private indexes serve the Simple API and not that one, and FR-8 and NFR-1 exist for them.

### Verified protocol facts

| Fact                                                                                                        | Verified                                                       |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Simple API JSON gives per-file `url`, `hashes.sha256`, `size`, `requires-python`, `yanked`, `core-metadata` | ✅ `pypi.org/simple/cryptography/`, api-version 1.4            |
| PEP 658 sidecar `<url>.metadata` returns full `METADATA` with `Requires-Dist`                               | ✅ ~2 KB for a 65 KB wheel                                     |
| sdists carry no sidecar                                                                                     | ✅ `cryptography-45.0.7.tar.gz` reports `core-metadata: false` |
| `pypi.org` and `files.pythonhosted.org` send `access-control-allow-origin: *`                               | ✅                                                             |
| `files.pythonhosted.org` permits `Range` and exposes `Content-Range` / `Accept-Ranges`                      | ✅                                                             |
| PEP 503 HTML carries hashes (`#sha256=`), `data-requires-python`, `data-yanked` and the metadata attribute  | ✅ by the standard                                             |
| **HTML carries no file size.** `size` exists only in JSON (PEP 700)                                         | ✅ by the standard                                             |

### Index formats in the field

| Index                   | JSON (PEP 691)                        | Checked    |
| ----------------------- | ------------------------------------- | ---------- |
| pypi.org                | yes                                   | 2026-09-12 |
| Nexus                   | from 3.93; `size` (PEP 700) from 3.94 | 2026-09-14 |
| GitLab package registry | **no — HTML only**                    | 2026-09-14 |
| devpi, Artifactory      | unconfirmed                           | 2026-09-14 |

So HTML is **in v1**: content-negotiate for JSON, fall back to HTML, and say which was used. The
HTML reader is a small regular expression over `<a href … data-*>`, because `DOMParser` exists in
a browser and not in Node. Where sizes are missing, § 3 says how they are learned.

---

## 1. Selecting an ecosystem

### The commands

| Command   | Ecosystem                                     | Mixed runs |
| --------- | --------------------------------------------- | ---------- |
| `packall` | `-e, --ecosystem` — `npm` (default) or `pypi` | yes        |
| `npmb`    | npm, fixed; no `--ecosystem` flag             | no         |
| `pypib`   | pypi, fixed; no `--ecosystem` flag            | no         |

**Ecosystem ids name the registry, not the tool** — `pypi`, not `pip` — and each fixed command is
`<id>b`. The flag is not `--manager`: `packall` never runs a package manager, and the value
selects a registry protocol.

Under `npmb` or `pypib`, a prefix naming the command's own ecosystem is accepted
(`pypib pypi:requests`), because prefixed specs are what the manifest, `--json` and share links
carry. A prefix naming another ecosystem is an error that names `packall`.

One definition builds all three commands: `--help` prints the command's own name, and the fixed
commands leave `--ecosystem` out of their flag set.

### The prefix grammar

> Split on the **first** `:`. If the text before it is a known ecosystem id, that is the
> ecosystem and the rest goes to that ecosystem's spec parser **untouched**. Otherwise the whole
> string is a spec for the run's default ecosystem.

| Spec                         | Ecosystem | Handed to that parser   |
| ---------------------------- | --------- | ----------------------- |
| `react@19.x`                 | default   | `react@19.x`            |
| `npm:@babel/core@^7`         | npm       | `@babel/core@^7`        |
| `pypi:requests==2.31.0`      | pypi      | `requests==2.31.0`      |
| `pypi:requests[socks]>=2.28` | pypi      | `requests[socks]>=2.28` |
| `https://example.com/x.whl`  | default   | the whole string        |

- **`=` could not separate a spec from its ecosystem.** `numpy>=1.0,<2` carries `=` inside the
  spec, so no split rule survives PEP 440.
- **First colon only** keeps Maven coordinates (`group:artifact:version`) intact later.
- **The known-id requirement** keeps URLs and dependency protocols (`workspace:`, `file:`,
  `git+https:`) out of the prefix namespace; they fall through to the default ecosystem exactly
  as today. Worth a test rather than being true by accident.
- No package name in npm or PyPI may contain `:`.
- npm's `npm:lodash@^4` alias lives in `package.json` dependency values and belongs to the npm
  ecosystem. The CLI prefix never reaches that parser.

The same grammar serves positional specs, `--spec`, `--spec-file` lines and `--force-spec`, where
a bare name or a pin names an output and a range does not yet. With npm as the default, `npm:react` and `react` dedupe as one spec.

### Bare means the default

A spec or file with no prefix belongs to the run's default ecosystem: `--ecosystem`, the fixed
command's preset, or `npm`. Being that default is the only special position npm has; everything
else ecosystem-specific belongs to the ecosystem's implementation.

### What prints

A package prints with its prefix **exactly when its ecosystem is not the run's default**, and each
ecosystem formats its own name and version:

| Command                              | Prints                                                         |
| ------------------------------------ | -------------------------------------------------------------- |
| `packall react`                      | `react@19.2.8`                                                 |
| `pypib requests`                     | `requests==2.32.3`, `urllib3==2.5.0`                           |
| `packall react pypi:requests`        | `react@19.2.8`, `pypi:requests==2.32.3`, `pypi:urllib3==2.5.0` |
| `packall -e pypi requests npm:react` | `requests==2.32.3`, `npm:react@19.2.8`                         |

Within one run every printed name is unambiguous, runs that exist today print byte-identically,
and a printed name pastes back into the same command.

### Program names in printed commands

Every printed command — `--help`, suggestions in errors, the `--dry-run` echo (FR-17) — uses the
name that was typed. When that name is not `packall`, `--dry-run` prints two lines: the command as
typed and its `packall` equivalent, which always names the ecosystem and, while that ecosystem is
experimental, passes `--experimental` for it (`pypib requests==2.32.3` and
`packall --experimental pypi --ecosystem pypi requests==2.32.3`; `npmb ms` and
`packall --ecosystem npm ms`). A suggestion that points at another ecosystem names that
ecosystem's command. The web form builds `packall` commands and prints `packall`.

### `--spec`, alias `-s`

A spec, repeatable, identical to a positional one: useful in scripts, for names beginning with
`-`, and as a named field in the web form. Not `-p`, which reads as `--platform`.

### PEP 508 only

PyPI specs use PEP 508 syntax. `requests@2.31.0` is an error suggesting `requests==2.31.0`; in
PEP 508, `@` introduces a direct reference (`name @ https://…`). `==` and `~=` need no quoting in
bash or PowerShell (verified); `>`, `<` and the `;` before a marker do, and the docs say so.

### A flag, not subcommands

Effect supports subcommands, so this is a choice. A subcommand asserts that a run _is_ one
ecosystem, which a mixed `packall` run contradicts; `descriptors.ts` would become a tree that the
parser, the web form (FR-W7) and the docs `<Flags>` all follow; and the fixed commands already
give the short form.

Flags that apply to one ecosystem carry an `ecosystem` field and follow FR-W7: the web form
soft-disables them, and their value stays valid in the form, the URL and the command. The CLI
accepts them in a run without that ecosystem, where they do nothing — as `--max-versions` already
behaves without `--all-versions`.

### Experimental ecosystems

**A run that bundles from an experimental ecosystem names it in `--experimental`.** Without it,
`packall` refuses the run before resolving anything, and the message names the flag to pass. With
it, the run prints one notice on stderr when it bundles from that ecosystem. stdout stays the
summary, so `--json` output parses as before. PyPI is the only experimental feature in the
ecosystems release.

```bash
packall -e pypi requests==2.32.3                          # refused: names --experimental pypi
packall --experimental pypi -e pypi requests==2.32.3      # bundles, with a notice
```

- **The flag is repeatable** and lists only what is experimental in the installed version. A name
  it does not know prints a warning and the run goes on. A feature that has graduated needs no
  flag, and a misspelled feature stays refused, so a misspelling cannot pass unnoticed.
  `--experimental-strict` turns the warning into an error. With nothing experimental, the flag
  stays and enables nothing.
- **`pypib` takes no flag and prints the notice itself.** Its `packall` equivalent passes
  `--experimental pypi`, so the echoed command still reproduces the run. Installing
  `@packall/pypi` is the choice to use it: `@packall/cli` depends on it, but npm puts only a
  directly installed package's commands on the `PATH`.
- **`--json` lists what the flag enabled** in `experimental`. A `pypib` run lists nothing there,
  since the command as a whole is experimental.
- **`cli-core` reads the flag and gates; `packall` decides what is experimental.** An ecosystem's
  plugin does not know it is experimental, so graduating it changes `packall` alone.
- **`/run` takes the same flag,** and the share-link allow-list carries it.

---

## 2. Environment targeting

### 2.1 Three axes, not a flag set per ecosystem

| Axis                       | Flag         | npm               | PyPI               | Maven                     | NuGet   |
| -------------------------- | ------------ | ----------------- | ------------------ | ------------------------- | ------- |
| **Target platform**        | `--platform` | `os`/`cpu`/`libc` | wheel platform tag | platform classifiers      | RID     |
| **Target runtime version** | `--python`   | —                 | interpreter tag    | (JDK level)               | (TFM)   |
| **Artifact kind**          | `--no-sdist` | —                 | sdist vs wheel     | sources / javadoc / tests | symbols |

> Reuse the cross-cutting flag with a per-ecosystem translation. Add a flag only when the
> dimension forms a true cross product with an existing one.

`--python` earns its flag: "every interpreter on `linux-x64`" and "`cp312` on every platform" are
both meaningful. Maven's classifier vocabularies differ per project (Netty `linux-x86_64`, LWJGL
`natives-linux`, RocksDB `linux64`), so that translation will be token matching with raw
passthrough, and FR-16's question is its primary interface.

**The CLI reads `--platform` once and hands the value to every ecosystem in the run.** Each
ecosystem decides which of its artifacts match (§ 10). `core` keeps only the parser for the shared
vocabulary (`linux-x64`, `win32`, `linux-x64-musl`), which names no ecosystem. `--python` and
`--no-sdist` are PyPI's own options and never reach `core`.

### 2.2 `--python`

```
    --python LIST       Interpreter versions to keep wheels for.
                        3.11 · 3.11,3.12 · 3.11-3.13 · cp311 · all
```

Same separator tolerance as `--platform`. **When omitted**, in order:

1. `.python-version` beside the `--file` — one exact version. Only beside a file: positional specs
   have no project directory.
2. `requires-python` in the input (`pyproject.toml`, `pylock.toml`, `uv.lock`), narrowed to the
   interpreters the index publishes wheels for.
3. Every interpreter with published wheels — FR-13 applied to interpreters. § 3 guards the cost.

No subprocess can ask the host which Python it has, so the host is never consulted. The run
prints what it chose (`python: 3.10–3.14 (from requires-python)`). Pure-Python (`py3-none-any`)
and stable-ABI (`abi3`) wheels fit every interpreter, so most packages never reach the question.

### 2.3 `--platform` for PyPI

| `--platform`     | Wheel platform tags kept                                 |
| ---------------- | -------------------------------------------------------- |
| `linux-x64`      | `manylinux*_x86_64`, `musllinux*_x86_64`, `linux_x86_64` |
| `linux-x64-musl` | `musllinux*_x86_64` only                                 |
| `linux-arm64`    | `manylinux*_aarch64`, `musllinux*_aarch64`               |
| `win32`          | `win_amd64`, `win32`, `win_arm64`                        |
| `darwin-arm64`   | `macosx_*_arm64`, `macosx_*_universal2`                  |
| `darwin-x64`     | `macosx_*_x86_64`, `macosx_*_universal2`                 |

The shared target's `libc` slot carries glibc/musl unchanged. Raw wheel tags pass through; an
unrecognised value is corrected rather than accepted. `any` matches every target.

---

## 3. The size threshold

### The numbers

PyPI multiplies platform × interpreter × ABI. Latest versions, measured 2026-09-12:

| Package               | Files | Every platform and interpreter | One target (cp313, linux-x64) |
| --------------------- | ----: | -----------------------------: | ----------------------------: |
| `numpy` 2.5.2         |    66 |                         833 MB |                       16.7 MB |
| `cryptography` 50.0.0 |    46 |                         211 MB |                         ~4 MB |

npm crosses the same line. Per-platform optional dependencies of one package, compressed,
measured 2026-09-14:

| Package                             | Platform packages | Download |
| ----------------------------------- | ----------------: | -------: |
| `@anthropic-ai/claude-code` 2.1.270 |                 8 | 780.5 MB |
| `bun` 1.4.2                         |                12 | 425.2 MB |
| `@rspack/binding` 2.2.3             |                14 | 280.2 MB |
| `next` 16.3.5                       |                 8 | 262.0 MB |
| `deno` 2.9.6                        |                 6 | 248.8 MB |
| `esbuild` 0.28.2                    |                26 | 115.0 MB |

### The rule

```
    --platform-threshold MB
                        Ask which platforms and interpreters to keep above this many MB
                        of platform-variant artifacts (default: ask at 250). A value you
                        pass is a limit; 0 removes it
```

|                              | Interactive                                                                               | Cannot ask (no TTY, `--json`, pipe) | `--yes`                 |
| ---------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------- | ----------------------- |
| **Omitted**                  | Over 250 MB: **asks**, with the byte cost of each option                                  | Keeps everything, **warns**         | Keeps everything, warns |
| **`--platform-threshold N`** | Over N: **refuses**, naming `--platform`, `--python` and the cheapest narrowing that fits | Over N: refuses                     | Over N: refuses         |
| **`0`**                      | No limit                                                                                  | No limit                            | No limit                |

It mirrors decision 15's `--layout-threshold`: passing a number states the answer, omitting it
leaves the question. `--yes` answers questions, and a stated limit is not one, so `--yes` does not
override it.

- **Every ecosystem.** An interactive `packall next` gains the question, an approved breaking
  change (§ 12). CI keeps working and gains a warning.
- **The predicate is bytes, not fan-out.** Six 200 KB wheels cost nothing; one 300 MB wheel costs
  everything. The question runs after resolution, when totals are known.
- **Every selected version counts,** so `--all-versions` over a range is guarded by the same
  number.
- **Not gated behind `--interactive`,** because a 50× multiplier is too large to be opt-in.
- **Declining the question keeps everything** (FR-16, FR-13).

```
numpy 2.5.2 publishes 65 wheels across 6 platforms and 5 interpreters.

  all                          66 files   833 MB
  linux-x64 · cp312,cp313       2 files    33 MB
  this machine                  1 file     17 MB
```

### Sizes an index does not send

HTML indexes, and JSON indexes without PEP 700, send no size. packall sends one ranged `GET`
(`Range: bytes=0-0`) per **platform-variant** file and reads the total from `Content-Range`.
Pure-Python files never need it. Where a registry does not expose `Content-Range` to a page, `/run`
reports `sizes unknown for <index>` and skips the check. Verify when the HTML path is built.

### No browser-specific default

`/run` is interactive (FR-W8), so `packall pypi:numpy` typed there gets the question. `--yes`,
`--json` and pipes behave the same in both adapters. The one browser-specific behaviour is a
limit, not a default: **NFR-13's 2 GB ceiling is checked at resolution time**, refusing before
anything is downloaded and naming the narrowing that fits.

---

## 4. Metadata acquisition

Per file, in order:

| #   | Source                                                        | Cost                                                               |
| --- | ------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1   | Simple API (JSON or HTML)                                     | one request per package                                            |
| 2   | PEP 658 sidecar `<url>.metadata`                              | ~2 KB                                                              |
| 3   | Ranged read of the wheel's ZIP central directory              | two requests, tens of KB                                           |
| 4   | sdist with PEP 643 static metadata (`Metadata-Version: 2.2+`) | one download                                                       |
| 5   | sdist without it                                              | **unknowable without a build**: classified, named, skipped (FR-20) |

For npm, one packument carries every version's dependencies. For PyPI they live per **file**, so
a node is: index → select a version → fetch that file's metadata → edges. The wave-based walk in
`resolve.ts` holds, with a metadata memo keyed by file URL beside the packument memo.

**Request cost scales with versions.** `--all-versions` over `boto3>=1` selects about 2,100
versions, each needing its own metadata request. The bundle is small (every `boto3` file together
is 0.50 GB) and the run is correct, only slow; the progress line shows it. Named in § 13.

---

## 5. Resolution

### Per environment

pip installs one version per name **per environment**, and a bundle serves many. So resolution
runs **once per selected interpreter**, with markers evaluated against that environment, and the
results are unioned. A package needing different versions on 3.9 and 3.13 gets both.

### Within an environment

For each name, include:

- **the best match for each edge**, as the npm walk does today, and
- **the best version satisfying every edge**, when one exists.

Report a conflict **only when no version satisfies every edge**, naming the edges and versions.

The bundle is a closed world at install time: pip resolves within what it holds, so extra
versions do not stop it and missing ones do. Each edge's best match covers the common graphs.
The version satisfying every edge covers graphs whose answer is nobody's best match: `<3`, `<2`
and `!=1.26.20` together need `1.26.19`.

A backtracking resolver remains a named gap (§ 13).

### Pinned input

A lockfile, or a `requirements.txt` whose every line is `==` with `--hash=`, is a complete graph:
no resolution, exact hashes. The docs lead with it.

### Selectors

- **A bare name** (`pypi:numpy`) means the newest release that is neither a prerelease nor
  yanked. Like npm's `latest` tag, it never expands, so `--all-versions` applies only to a range.
- **PEP 440** is read and ordered by `@renovatebot/pep440`: no dependencies, ESM, no `node:` or
  `process`. Specifiers match in `packages/pypi/src/versions.ts`, over what it reads. A test
  table pins prereleases, local versions, `===`, `==1.*` and `~=`. Its `engines`
  (`^22.11.0 || >=24.10.0`) is one reason for § 12's engines change.

### Markers gate edges

PEP 508 markers attach to **edges**, where npm's `os`/`cpu` attach to packages. Each is evaluated
against the environment being resolved.

### Names

PEP 503 normalisation (`Foo.Bar_Baz` → `foo-bar-baz`) addresses the index; wheel filenames use the
escaped form. They are two different transforms of one name.

---

## 6. Input

### Three ways in

| Input                 | Per run | Ecosystem                          |
| --------------------- | ------- | ---------------------------------- |
| positional / `--spec` | any     | per spec: prefix, else the default |
| `--spec-file`         | any     | per line: prefix, else the default |
| `--file`              | **one** | the default, always                |

**Specs are independent of `--file` and its lockfile.** The file's graph, pinned by its lockfile
when one applies, and the specs' graph resolve separately, then merge and deduplicate by key.
`packall --file package.json react` bundles the locked `react@19.2.0` **and** the latest `react`;
a spec naming exactly the locked version is downloaded once. This replaces today's refusal to
combine specs with a lockfile, and because every run is "the file's graph plus the specs' graph",
a mixed run needs no further merge rule.

### `--spec-file`

A spec list is packall's own format, not an ecosystem's: one spec per line, `#` and `//`
comments, each line following the spec rules above. `--spec-file` (alias `--specs-file`) takes any
text file, is repeatable, and combines with `--file`. `--file` no longer reads spec lists, an
approved breaking change (§ 12).

### `--file`

Each ecosystem declares the input files and lockfiles it reads; `core` owns only the spec list.

- **Structured files are recognised by content,** as FR-6 says today, so `--file deps.json` holding
  a `package.json` still works. Lockfiles are checked before manifests, and `Pipfile.lock` (JSON)
  is told apart from `package.json` by content.
- **A text file is the default ecosystem's text format, whatever its name.** pip's `-r` takes any
  name, and so does `-e pypi --file anything.txt`.
- **npm has no text format.** `packall --file requirements.txt` under npm is an error naming
  `-e pypi`, `pypib` and `--spec-file`.
- **Content the ecosystem cannot read is an error naming the way out.** TOML under npm names
  `-e pypi`. Nothing is re-read under another ecosystem.

`Flag.File` checks existence and file type only, never the name, so extensionless files such as
`Pipfile` pass parsing.

### Python files, v1

| File                              | Kind           | v1                                                                                                                         |
| --------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pylock.toml`, `pylock.*.toml`    | lock (PEP 751) | ✅ the standard; built first                                                                                               |
| `uv.lock`                         | lock           | ✅                                                                                                                         |
| `pdm.lock`                        | lock           | ✅                                                                                                                         |
| `poetry.lock`                     | lock           | ✅                                                                                                                         |
| `Pipfile.lock`                    | lock           | ✅ no dependency edges; see below                                                                                          |
| `requirements.txt` (any name)     | manifest       | ✅ `-r`/`-c` (recursive, cycle-guarded), `--hash=`, `-e`, `--index-url`, `--extra-index-url`, `--find-links`, markers      |
| `pyproject.toml` — PEP 621        | manifest       | ✅ `[project].dependencies`, `[project.optional-dependencies]`, `[dependency-groups]` (PEP 735), `[build-system].requires` |
| `setup.cfg`                       | manifest       | ✅ `[options] install_requires`                                                                                            |
| `pyproject.toml` — poetry dialect | manifest       | ⚠️ named: caret/tilde ranges are a third version grammar                                                                   |
| `Pipfile`                         | manifest       | ⚠️ named: always an error naming `--file Pipfile.lock` and the export command                                              |
| `setup.py`                        | manifest       | ❌ refused: executable Python                                                                                              |

**Every lock is read; only vendor manifest dialects are named.** A lock is a schema over (name,
version, hashes), and `locked-resolve` already asks the registry for the artifact metadata a
lockfile does not record, which is why `pnpm-lock.yaml` works without tarball URLs. What is
expensive is the poetry **manifest** dialect's third version grammar.

**`setup.py` is refused, not parsed.** `install_requires` is routinely computed; a regex or AST
walk gets the easy cases and silently under-bundles the rest.

```
setup.py declares dependencies in code, which packall will not execute.
  Static alternatives it can read:  setup.cfg  ·  pyproject.toml
  Or generate a pinned list:        uv pip compile setup.py -o requirements.txt
  Then:                             pypib --file requirements.txt
```

**A lock without dependency edges bundles correctly but cannot attribute packages to roots.**
`Pipfile.lock` is a flat map. The run says so and falls back from `per-spec` to `single`.

**PEP 751's `[[packages.dependencies]]` is informational for installers.** packall does not
install, and the lock lists every package's artifacts directly.

### `--lockfile`

The npm rule, unchanged in shape (`cli-core/src/input/lockfile.ts`):

- `detect` (default) applies to `--file pyproject.toml` as it does to `package.json`, walking up
  the directories, so a uv workspace member finds the root `uv.lock`.
- One candidate is used. **Several refuse** outside `--interactive`, naming each and
  `--lockfile <format>`; two `pylock.*.toml` files count as several. Under `--interactive` it asks.
- Values gain `uv`, `pylock`, `poetry`, `pdm` and `pipenv`; a path still works. There is no `pnpm`
  value under pypi: pnpm writes Python locks as `pylock.toml`, which is read as `pylock`.
- A lockfile passed to `--file` skips detection.

### Existing behaviour to fix

- **`stripComment` cuts at the first `#`.** pip treats `#` as a comment only at line start or after
  whitespace, so `pkg @ https://…/x.whl#sha256=…` must keep its fragment. The requirements reader
  uses pip's rule.
- **`Pipfile.lock` is JSON.** Without a detector entry it reads as a `package.json` with no
  dependencies. Detection order is fixed with the lock readers.

---

## 7. Identity and output

### Keys and the API

**Every internal key carries its ecosystem, npm included** (`npm:react@18.2.0`). The key is an
opaque identity with one format for every ecosystem, and nobody parses it: `PackageSpec` and
`ResolvedPackage` gain an `ecosystem` field beside `name` (bare), `version` and `raw`.

Two packages can share a name and version across registries. `requests` exists on both npm and
PyPI and shares 0.2.0, 0.2.1, 0.2.2 and 0.3.0, and a mixed run holds both in the merged resolution,
root dedup and the collision checks.

### Wheel filenames are never rewritten

pip parses `{name}-{version}(-{build})?-{python}-{abi}-{platform}.whl` to decide compatibility.
`flatName`'s rule applied to a wheel produces a file pip will not install. For PyPI the rule is
**the filename the index served, verbatim**: the counterpart of FR-22 and FR-23, answering the
same question, "is the file's name read on the way back in?" For an npm tarball, no. For a wheel,
yes.

### Layouts, one ecosystem

| Layout     | npm (today)              | pypi                                                                                         |
| ---------- | ------------------------ | -------------------------------------------------------------------------------------------- |
| `flat`     | `@types-node@20.0.0.tgz` | filenames unchanged: `pip install --no-index --find-links ./bundle`                          |
| `dir`      | registry tree            | PEP 503 `simple/` tree with `#sha256=` fragments: `pip install --index-url file:///…/simple` |
| `per-spec` | one archive per root     | one archive per root, holding one of the above                                               |
| `single`   | one deduplicated archive | same                                                                                         |

The `simple/` index is generated HTML with **relative** links, so the tree works wherever it is
placed. It is string building, and browser-safe.

### Layouts, mixed runs

A run nests by ecosystem **exactly when it holds more than one ecosystem**, and `--dry-run` shows
the shape before anything is written.

**Nesting and the prefix follow different conditions.** Nesting counts the ecosystems in the run.
The prefix asks whether a package's ecosystem is the run's default (§ 1). `packall
pypi:requests==2.32.3` holds one ecosystem, so it does not nest, and PyPI is not its default, so
the package prints as `pypi:requests==2.32.3` and its `per-spec` archive is
`pypi+requests==2.32.3.tgz`.

- **Single-ecosystem runs write today's output**, byte-identical.
- **`dir`, `single` and `flat`**: one directory per ecosystem at the root, the default included:

    ```
    bundle/
      npm/     lodash/-/lodash-4.17.21.tgz
      pypi/    simple/index.html
               simple/requests/index.html
               simple/requests/requests-2.32.3-py3-none-any.whl
      IMPORT.md
      bundle-manifest.json
    ```

- **`per-spec`**: archives stay side by side at the root, each named for its root **as printed**,
  with `:` mapped to `+` because a colon is invalid in a Windows filename: `react@19.2.8.tgz`,
  `pypi+requests==2.32.3.tgz`.
- **`IMPORT.md`** gets one section per ecosystem present.

**The default nests too.** Every ecosystem id is a published npm package (`npm`, `pypi`, `maven`,
`nuget`, `apk`), and so is `simple`. With the default left at the root, npm's `pypi` would write
into the PyPI subtree, or npm's `simple` into the PEP 503 index.

FR-22's refusal stays for anything left: it refuses before downloading and names both specs.

**Staging keeps ecosystems apart on the same condition.** In `dir` and `single` the staging tree
is the output tree, archived or copied as it stands, so it nests exactly when the output does. In
`flat` and `per-spec` the files a run downloads are staged under their ecosystem's id before they
are linked into place. Two ecosystems that serve the same name, version and filename never share a
staging path.

### Manifest v2

`MANIFEST_VERSION` becomes **2 for every bundle**, an approved breaking change. One entry per
package, with its files:

```json
{
	"manifestVersion": 2,
	"registries": {
		"npm": { "url": "https://registry.npmjs.org/" },
		"pypi": { "url": "https://pypi.org/simple/" }
	},
	"packages": [
		{
			"ecosystem": "pypi",
			"name": "numpy",
			"version": "2.5.2",
			"reasons": ["root:pypi:numpy"],
			"files": [
				{
					"filename": "numpy-2.5.2-cp313-cp313-manylinux_2_28_x86_64.whl",
					"path": "pypi/simple/numpy/numpy-2.5.2-cp313-cp313-manylinux_2_28_x86_64.whl",
					"url": "https://files.pythonhosted.org/…",
					"hashes": { "sha256": "…" },
					"bytes": 16700000,
					"tags": ["cp313-cp313-manylinux_2_28_x86_64"]
				}
			]
		}
	]
}
```

An npm package has exactly one file. `registry` becomes `registries`, keyed by ecosystem, and
`options` gains `python` and `platformThreshold`. A package served by a registry other than its
ecosystem's entry carries its own `registry` (§ 9). The package stays the unit that `roots`,
`reasons` and the totals count.

### `--json`

Only additions. `roots[]` and `packages[]` gain `ecosystem`, `packages[]` gains `files[]`, and the
summary gains `experimental` (§ 1). `tarball` and `integrity` stay, and are `null` for a package
with more than one file. `unverified` uses the printed form (§ 1), so today's runs print the same
strings.

---

## 8. sdists, and what a bundle does not promise

**Cross-platform implies wheels only.** An sdist compiles on the target, which needs a toolchain
packall cannot ship. When `--platform` names something other than the host, a missing wheel is a
reportable gap, not a silent sdist substitution.

**An sdist in a bundle is not an offline install.** Installing it runs a PEP 517 build, and the
backend in `[build-system].requires` (`setuptools`, `hatchling`, `maturin`, …) is itself a
download.

**v1:**

- Prefer wheels; include an sdist only when no wheel matches a selected target.
- Warn, naming the package and the build backend its `[build-system].requires` asks for.
- `--no-sdist`, from a boolean `sdist` flag that defaults to on (like `--no-optional`), forbids the
  fallback and fails loudly on a missing wheel. It carries `ecosystem: "pypi"` (§ 1).
- Bundling `[build-system].requires` closures is a follow-up (§ 13).

---

## 9. Configuration and auth

Discovery is a host property and the protocol is not: the split `decisions.md` already records for
`.npmrc`. `@packall/pypi/node` discovers; the browser layer parses a file it was handed.

- **Index URL:** `PIP_INDEX_URL`, `pip.conf` (`~/.config/pip/pip.conf`, `~/.pip/pip.conf`,
  `%APPDATA%\pip\pip.ini`), `UV_DEFAULT_INDEX`, `[[tool.uv.index]]` in a `pyproject.toml`.
- **Auth:** credentials in the index URL, and `~/.netrc`.
- **Not keyring,** which is a subprocess and a native dependency.
- **TLS:** `pip.conf`'s `cert` and `trusted-host` map onto `Transport.Options.tls`; an unreadable
  `cert` warns, as `cafile` does.
- **One index is asked unless `--registry-fallback` is passed.** An `extra-index-url`, in
  `pip.conf` or in a requirements file, is a candidate after the index and never a second source
  of versions (below).
- NFR-5's telemetry allow-list gains its `pypi.org` twin.

All of it falls under NFR-5 in the browser: `Redacted`, never persisted, never in a share link.

### Registries

`--registry` is repeatable and uses the prefix grammar of § 1. `core` splits off the ecosystem id
and hands the rest to that ecosystem, which reads it as it likes. npm reads a scope before `=`:

| Value                                | Applies to                                                          |
| ------------------------------------ | ------------------------------------------------------------------- |
| `https://mirror.example`             | the default ecosystem's default registry                            |
| `npm:https://mirror.example`         | npm's default registry                                              |
| `npm:@acme=https://npm.acme.example` | npm packages in `@acme`                                             |
| `npm:*=https://mirror.example`       | every npm package no scoped entry claims; `.npmrc` is not consulted |
| `pypi:https://pypi.example/simple`   | PyPI's index                                                        |

The known-id requirement does the same work here as for specs: `https:` is not an ecosystem. The
catch-all is written `*=` or `all=` ([plan](pypi-plan.md) § 8).

**Each package gets an ordered list of candidates.** For npm:

1. The command-line entries for the package's scope, in the order given.
2. Then one of two things. With a catch-all on the command line, the catch-all entries in the
   order given, and nothing from `.npmrc`. Without one, `.npmrc`'s line for the scope and then the
   default registry, which a bare `--registry` replaces as npm's own flag does.

**Only the first candidate is asked, unless `--registry-fallback` is passed.** With it, a "not
found" moves to the next candidate, and nothing else does. An authentication failure or an
unreachable registry stops the run. Without the flag, a scope entry ahead of the default is the
ordinary case and says nothing. The run warns when a command-line entry sits behind another of the
same rank, because it was given and can never be asked.

**Fallback is opt-in because it can hand a private name to a public registry.** With it on, a
private name missing from its registry is asked of the next one. If that is a public registry or
its mirror, anyone can publish the name there, and the bundle takes their package. A registry that
is down stops the run for the same reason: a timeout treated as "not found" would send every
private name onward.

**Versions are never merged across registries.** The first registry that knows a name is the
registry for that package. If it holds no version the range accepts, the run fails and names it.
With `@acme/ui` 1.4.0 on the first registry and 2.0.0 on the second, `@acme/ui@^2` fails.

**The list is the ecosystem's, and walking it is `core`'s.** Scopes, the catch-all and `.npmrc`
are npm's. PyPI has no scopes. Its list is the `--registry pypi:` entries in the order given or,
without any, the discovered index followed by its extra indexes. Nothing on the seam mentions a
scope.

**A requirements file's index lines are discovered configuration.** `--index-url` in the file is
the discovered index, ahead of `pip.conf`, and each `--extra-index-url` follows it in file order.
`--registry pypi:` entries replace all of them. pip takes the best version across those indexes.
Here an extra index is asked only under `--registry-fallback`, and only for a name the index does
not know. Without the flag the run warns that the extra index was not used.

**The registry that answered for a package serves its artifacts.** The resolved package records
it, and the download uses that record. It does not ask again by name, which with
`--rewrite-tarball-host` would send the request to the first candidate after a later one resolved
the package.

**The manifest keeps today's shape until v2.** `registry` names the default, and each package's
`tarball` is the URL its registry returned. Manifest v2 adds the answering registry to a package's
entry when it is not its ecosystem's entry in `registries` (§ 7).

---

## 10. Structure

### Ecosystems do not know about each other

An ecosystem implementation answers as if it were the only one in the run. **Everything that
exists because a run holds more than one ecosystem lives in `core`:** qualifying keys, printing
prefixes, nesting output, merging graphs, deduplication, collision checks, and assembling
`IMPORT.md` from per-ecosystem sections.

| The ecosystem answers                           | `core` adds                          |
| ----------------------------------------------- | ------------------------------------ |
| a spec parsed from unprefixed text              | the prefix split and routing         |
| name and version formatted (`requests==2.32.3`) | the prefix, when not the default     |
| an artifact's path in a single-ecosystem layout | the `<id>/` directory in a mixed run |
| its import-guide section                        | the `IMPORT.md` around the sections  |
| index files with relative links                 | where the tree is placed             |

### `core` names no ecosystem

**A rule two ecosystems answer differently is a method on the seam, and its implementations live
in the registry packages.** `core` holds no ecosystem's id, grammar, version scheme, dependency
fields, platform vocabulary, file formats or paths. A new ecosystem is a new package, and `core`
does not change for it.

`Registry` stays the network, an `Ecosystem` holds the pure rules, and one router holds a set of
each, selected by data:

```ts
abstract class Ecosystem<EdgeMetadata = unknown, PackageMetadata = unknown> {
	abstract readonly id: string;
	abstract parseSpec(text: string): SpecParse;
	abstract formatPackage(name: string, version: string): string;
	// and a method for each rule below
}

type Ecosystems = {
	readonly default: Ecosystem;
	readonly of: (id: string) => Ecosystem | undefined;
};
```

Each implementation declares its id as a literal (`readonly id = "npm"`). `core` stops depending on
ecosystem-specific packages, `semver` among them, when Phase 1 moves version selection behind the
seam.

**`core` walks the graph and the ecosystem answers at each node:** which versions satisfy a
requirement, how two versions order, which edges a version has, whether an edge applies in an
environment, and whether an artifact matches a target. The walk, its memo and its concurrency stay
in `core`, so npm and PyPI share one. An ecosystem whose resolution is not edge by edge would need
a method that resolves its own roots. Nothing needs one yet, and adding it would break nothing
(§ 13).

**A manifest is edges, artifacts and metadata.** npm's `dependencies`, `optionalDependencies`,
`peerDependencies`, `os`, `cpu` and `libc` stop being fields `core` knows:

```ts
type Edge<Metadata = unknown> = {
	readonly name: string;
	readonly requirement: string;
	readonly optional: boolean;
	readonly label: string;
	readonly metadata: Metadata;
};
```

`core` asks the ecosystem's `requiresEdge` whether an edge that cannot be resolved stops the run,
which by default reads `optional`, and prints `label` in a reason (`optional:esbuild@0.23.0`). npm's labels are `prod`, `optional`, `peer` and
`dev`, so its bundles do not change.

**A manifest and an edge each carry `metadata`, and it is the ecosystem's.** npm publishes `os`,
`cpu` and `libc` on the package, so they sit on the manifest. PEP 508 puts a marker on the edge, so
PyPI's sits there. `core` carries both, hands them back, and never reads them.

**The ecosystem decides with the edge and the package it led to.** npm narrows by platform only
along an optional edge. A required dependency filtered by platform would give a bundle that
installs nowhere. That rule is npm's, so `core` asks the ecosystem with both in hand and does not
test the edge itself.

**The metadata types are parameters of `Ecosystem`, one for edges and one for packages.** npm is
`Ecosystem<NpmEdgeMetadata, NpmConstraints>`: its edges carry their kind, and its packages carry `os`,
`cpu` and `libc`. The router holds `Ecosystem<unknown, unknown>`, with no assertion on either
side.

**The seam's members stay methods.** The router's type accepts an implementation only because
TypeScript compares method parameters bivariantly. Written as function-typed properties, no
implementation is assignable to it. Nothing in the types stops `core` handing one ecosystem
another's edge. `core` returns each edge to the ecosystem its package names, and a test with two
fake ecosystems holds it to that.

**Options belong to whoever reads them.** `core`'s options hold what belongs to the run: layout,
output directory, concurrency, dry run. `--no-optional`, `--no-peer`, `--python` and `--no-sdist`
reach their ecosystem as its own options, and each ecosystem writes its part of the manifest's
options block, npm under the keys it has today. `--platform` is § 2.1's shared flag. The platforms
a closure contains, which the platform question and the size threshold both need, come from the
ecosystem.

**Output order is name, then the ecosystem's version order,** with the ecosystem id first in a
mixed run.

### The seam grows with its first real use

**An ecosystem returns plain data from `parseSpec`.** Its `SpecParse` is either
`{ _tag: "Parsed", spec }` or `{ _tag: "Invalid", reason }`. The parser sees only the text after
a recognised prefix. It can return either object without constructing a core error or passing a
value between copies of Effect. The router knows the full input, so it restores `raw` on success
and constructs `InvalidSpecError` with the original input and the parser's reason on failure.

Core's `parseSpec` returns Effect's `Result` so callers can pass it directly to `Effect.fromResult`.
An ecosystem's `readInputFile` and `selectVersions` still return `Result`.

**Phase 1** builds the router, `parseSpec` and the reader for `--file`, then moves the rules npm
already has in `core` behind the seam. Nothing about those is a guess, and the conformance suite
holds npm's output still while they move. The reader comes early for two reasons: npm's files
alone settle its shape, and until an ecosystem owns it `core` would read a `package.json` in a
PyPI run.

**Phase 2** adds what only PyPI has (environments, per-file metadata, index files, Python's input
and lockfile formats), each as a method that lands with its PyPI implementation, and changes
`Registry` for per-file metadata. A method PyPI needs is designed against PyPI. It is never a
conditional in `core`.

**Selection is by data, not by substituting services per node.** The backends hold transports and
memoised caches that must outlive any one node of the walk, and a service whose identity changed
per node would break the walk's cache. Only the backends the parsed specs reference are built, so
`packall react` constructs no PyPI client.

### `dists` and `Registry`

`PackageManifest.dist` is singular because npm publishes one tarball per version. It becomes
`dists: ReadonlyArray<PackageDist>`, and each dist gains `filename`, ecosystem-opaque `tags` and
hashes beyond SRI: PyPI sends hex `sha256`, and `integrity.ts` verifies SRI and hex `sha1` today.
`Registry.download` takes one dist. PyPI's per-file metadata needs an operation the packument shape
cannot express, and Phase 2 designs it. Both are approved breaking changes (§ 12).

This touches `download.ts`, `integrity.ts`, `layout.ts`, `manifest.ts`, `resolve.ts`,
`locked-resolve.ts`, `bundle.ts` (including staging paths derived from `packagePath`), and
`npm`'s packument decoding and download.

### New packages

```
packages/pypi/                 the Simple API backend and the pypi Ecosystem; pip.conf / .netrc under /node;
                               the pypi plugin under /command; pypib under /bin
packages/cli-core/             what every command shares: the factory, descriptors, input, prompts,
                               the renderer and the summary; main under /node
packages/core/src/ecosystem/   the seam: the Ecosystem class, the router and the prefix split
```

`pypi` follows the package setup `npm` has: tsdown writes `exports` with the
`@packall/dev.src` condition, and Vitest reads that condition from `ssr.resolve.conditions`. It
joins the changesets `fixed` group and gets Fallow zones.

### The commands

- One factory builds each command from `{ name, ecosystems, default? }`, where `ecosystems` is a
  list of plugins: one for a fixed command, several for a mixed one. `bundleCommand` stays
  exported as the `packall` command it builds.
- **A plugin is everything one ecosystem brings to a command:** its `Ecosystem`, its `Registry`
  backend, its flag descriptors and its configuration discovery. The `--ecosystem` choices, the
  help and the web form derive from the list. The factory imports no registry package, and the
  entry files do.
- **Every entry file lives in `src/node/bins/` of the package that owns the command**:
  `packall.ts` in `cli`, `npmb.ts` in `npm`, `pypib.ts` in `pypi`. Each starts with its own
  `#!/usr/bin/env node` and sits in its package's Fallow zone for entry files, which may import
  the Node layers.
- tsdown builds them through the object form of `entry`, keyed `bin/*`, so the output drops
  `node/`: `dist/bin/<command>.js`, published as `@packall/<package>/bin/<command>`.
  `@packall/cli/bin` stays an alias to `bin/packall`. An entry file runs its command when loaded,
  so no subpath re-exports one.
- `process.argv[1]` cannot say which command ran: Windows shims invoke the shared file, so every
  command would see the same file name.
- tsdown writes `bin` from `exports.bin` in each package's `tsdown.config.ts`, and `package.json`
  is regenerated on build.
- The browser runner registers each command name and passes it to the command it runs.

---

## 11. Browser compliance

Every piece satisfies NFR-2: no `node:` module and no `process` on any main entry.

| Capability                                        | Approach                                                          | Browser-safe                          |
| ------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------- |
| Simple API JSON                                   | `Accept: application/vnd.pypi.simple.v1+json`                     | ✅                                    |
| Simple API HTML                                   | regular expression over anchors and `data-*` attributes           | ✅                                    |
| Download                                          | `fetch`; CORS `*` on pypi.org                                     | ✅                                    |
| Ranged METADATA read, ranged size probe           | `Range`; `Content-Range` exposed on pypi.org                      | ✅ pypi.org; private indexes to check |
| SHA-256 verification                              | `effect/crypto/Digest`                                            | ✅                                    |
| TOML                                              | `smol-toml`, pure JS                                              | ✅ new dependency in `core`           |
| ZIP entry read                                    | `DecompressionStream('deflate-raw')` + a central-directory reader | ✅ new code                           |
| `.tar.gz` read (sdist `PKG-INFO`)                 | A header reader of its own + `DecompressionStream`                | ✅                                    |
| PEP 440                                           | `@renovatebot/pep440`                                             | ✅ checked: no `node:`, no `process`  |
| PEP 508 markers, wheel tags, `simple/` generation | pure logic                                                        | ✅                                    |
| `pip.conf` / `.netrc` discovery                   | `@packall/pypi/node`; the browser parses a handed file            | ✅                                    |

---

## 12. Compatibility and release

### Breaking changes, approved

| Change                                                                                                                  | Affects                                      |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `--file` no longer reads spec lists; `--spec-file` does                                                                 | CLI users, docs, share links                 |
| The size question is asked for npm too                                                                                  | interactive npm runs over 250 MB             |
| Keys carry the ecosystem: `RootResolution.closure` / `closures`, `BundleResult.unverified`, `packageKey()`              | library users                                |
| `PackageManifest.dist` → `dists`                                                                                        | library users, custom `Registry` backends    |
| `Registry.Service`: `download` takes one dist, plus per-file metadata                                                   | custom `Registry` backends                   |
| `bundle-manifest.json` → `manifestVersion: 2`                                                                           | tools reading bundles after import           |
| `@packall/cli` engines → `^22.22.2 \|\| ^24.15 \|\| >=26`; tsdown target `node22`                                       | Node 20 users (end of life April 2026)       |
| A bare `--registry` replaces only the default registry; `npm:*=<url>` sends every package no scoped entry claims to one | CLI users with scoped registries in `.npmrc` |
| `PackageManifest` carries `edges` and ecosystem metadata in place of npm's dependency and platform fields               | library users, custom `Registry` backends    |
| Dependency scope and platform matching leave `core`'s options and exports for the npm ecosystem's                       | library users                                |
| The command factory takes ecosystem plugins                                                                             | embedders of `@packall/cli`                  |

### Kept compatible

- `--json` only gains fields (§ 7).
- `bundleCommand` stays exported beside the command factory.
- Specs with a lockfile now combine instead of refusing, so a command that failed starts working.
- Single-ecosystem output paths are unchanged.
- Every file an npm run writes is byte-identical, `bundle-manifest.json` included, until manifest
  v2 changes it on purpose.

### Release line

- A protected **`next`** branch, cut from `main`. Every YL-86 sub-issue MR targets it; `main` is
  merged into it regularly and keeps releasing stable versions.
- `next` carries changesets pre mode with the `beta` tag, and **no version commit lands on it,** so
  it publishes nothing. The web preview deploys from `next` from the end of Phase 2.
- **The ecosystems release waits for Phases 1 to 5** of the plan's § 7. It is a minor, numbered
  whichever comes next on `main` when it ships, with PyPI experimental (§ 1).
- At the end, a release branch cut from `next` takes `changeset pre exit` and the version
  commit and merges into `main` directly, so the version commit never lands on `next`. One
  `latest` release carries every breaking change, then the announcement on the blog, which links
  the migration guide in the docs.
- **PyPI graduates in a later release,** once every cuttable item in the plan's § 7 has landed, no
  correctness bug against PyPI is open, and the ecosystems release has been in use for a few weeks.
  A second announcement says so.

---

## 13. Named gaps

| Gap                                                                                                            | §   |
| -------------------------------------------------------------------------------------------------------------- | --- |
| No backtracking resolver; a conflict is reported when no version satisfies every edge                          | 5   |
| An ecosystem whose resolution is not edge by edge needs a method the seam does not have yet                    | 10  |
| `[build-system].requires` closures are warned about, not bundled                                               | 8   |
| `setup.py` is refused by design                                                                                | 6   |
| The poetry `pyproject.toml` dialect and `Pipfile` are named, not read                                          | 6   |
| A lock with no dependency edges cannot drive `per-spec`                                                        | 6   |
| pip's best version across indexes is not reproduced: an extra index is a candidate under `--registry-fallback` | 9   |
| `--all-versions` on PyPI costs one metadata request per selected version                                       | 4   |
| Size probing relies on `Content-Range`; a registry that does not expose it to a page skips the check in `/run` | 3   |

---

## Appendix — commands this spec makes work

```bash
# One pinned package
packall pypi:requests==2.32.3
pypib requests==2.32.3               # the same run

# A fixed command stays in its ecosystem
pypib npm:react                      # error: names packall
pypib pypi:requests                  # fine

# Mixed, through packall only; output nests by ecosystem
packall npm:react@19 'pypi:numpy>=2.0' --python 3.12 --platform linux-x64 --layout single

# The documented happy path: a resolved lock
pypib --file pylock.toml --platform linux-x64 --python 3.12
pypib --file pyproject.toml          # finds uv.lock beside it, or above it

# A file and specs together; the lock pins only the file
packall --file package.json react    # the locked react plus the latest react

# Spec lists, any name, repeatable
packall --spec-file approved.txt --spec-file extra.txt

# One scope from its own registry, everything else from a mirror
packall react @acme/ui --registry npm:@acme=https://npm.acme.example --registry 'npm:*=https://mirror.example'

# CI
pypib --file requirements.txt --platform-threshold 2000 --json

# What refuses
pypib numpy --platform-threshold 250 --yes
#   → names --platform, --python, and the cheapest narrowing that fits
```
