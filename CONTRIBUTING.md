# Contributing

Issues and pull requests are welcome on [GitHub](https://github.com/packall-dev/packall). For a
security vulnerability, follow [SECURITY.md](SECURITY.md) instead. Everyone taking part is
expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Setup

You need Node (`^22.22.2`, `^24.15` or `>=26`) and Corepack, which provides the pnpm version pinned in
`package.json`.

```bash
corepack enable
pnpm install
```

Run every command from the repository root, through pnpm.

For Effect hovers, completions, navigation and refactors, run `pnpm run setup:editor` before opening
the workspace in VS Code. Then install the recommended TypeScript 7 extension, open a TypeScript
file, and accept the prompt to use the workspace SDK. If VS Code is already open, run
**Developer: Reload Window** after setup.

If VS Code saved the stock SDK path, restore `"js/ts.tsdk.path": "./out/effect-typescript"` in
`.vscode/settings.json` and reload the window. To select the SDK manually, run
**TypeScript: Select TypeScript Version…** and choose **Use Workspace Version** for `out/effect-typescript`.

Run setup again after updating TypeScript or `@effect/tsgo`, then reload VS Code. Builds and type
checks use the standard TypeScript compiler.

## Before you open a pull request

```bash
pnpm run verify
```

This runs `check`, `test`, `test:boundaries`, `lint` and `fmt:check` in that order, stopping at the first failure,
and it is the same command CI runs. Lint warnings do not fail it, but the tree has none, so do not
add any.

`pnpm run lint` runs the repository's stock Oxlint and the Effect rules. Run
`pnpm run lint:effect` for just the Effect pass. The Oxc editor extension and `pnpm run lint:fix`
use the stock lint configuration.

If `fmt:check` fails, format only the files you changed with `pnpm exec oxfmt <path>…`, then read
the diff: the formatter also sorts imports.

`pnpm run verify` does not generate the API reference. If you change a package's `exports`, also
run `pnpm exec turbo run docs:gen --filter=@packall/web`: a new subpath needs a description in
`apps/web/scripts/api-reference.mjs`, and the site build fails without one.

For changes to the graph walk or ecosystem boundary, time the same large closure before
and after and report both figures. For guide changes, check examples against the built
commands and build the site with `pnpm run build --filter @packall/web`.

### Check host routing and approvals locally

Run `pnpm --filter @packall/host run oracles` to compare the host with an independent model.
This opt-in [TanStack Oracles](https://tanstack.com/oracles/latest) check replays the
[playground scenarios](packages/host/test/oracles/playground.json). For seed 223 and a random
seed it generates 64 inspection histories and 16 in-memory dry runs with up to four steps each.
An inspection history has at most six specs and five policy steps.
The playground file holds sanitized inputs only. Each override installs uv under the named
registration, and each step replaces the previous approvals.

For a generated failure, keep the seed, shrunk history and expected and actual values.
Run the printed `Replay` command from `packages/host` to check that example again.
In PowerShell, use a separate shell for replay and close it afterward. The replay variables
stay set in that shell and would limit the next full run to the same example.
The calibration passes only when the model catches a driver that remembers a revoked approval.

### Compare plugin decisions in the browser

Open `/playground`, choose **Compare frozen mode** and check **Compare both builds**.
The first example uv descriptor lacks `frozen`. The second accepts it and asks the host
for the `pypi:native` approval. Clear `py:*` to see deny block the proposal. Inspection
uses static metadata. It cannot tell you what a file contains or whether a plugin would
accept the values at run time.

The [catalog](apps/web/src/features/playground/catalog.ts) pairs each inspection build
with its host, SDK, npm and PyPI editions. Both examples share the same host chunk.
Until the host and SDK ship, only the moving `next` preview supports inspection.
Deployed links pin the commit and example versions. A changed revision requires an explicit
switch. Local builds without a revision omit the share link.

For a release, add a literal lazy import for each supported build and record its exact
editions and scenario format. Measure the additional chunks before retaining three minor
lines and, after 1.0, the last minor of the previous major. Remove unsafe builds from
the selectable catalog and keep their IDs in `retiredBuilds` so old links explain why.

### The conformance snapshots

`packages/cli/e2e/conformance` runs the real command over a table of pinned specs, against
recorded packuments rather than a network, and records what each run produced: the requests it
made, the printed summary, `--json`, and every file in the output tree. `pnpm run verify` runs it;
`pnpm exec turbo run conformance` runs it alone.

**A snapshot that moves unasked is a defect, not a stale fixture.** Whatever changed, changed what
a user receives, so a moved snapshot is read rather than absorbed.

Recording is for a case that has no snapshot yet, or for a fixture that was deliberately changed:

```bash
pnpm exec turbo run conformance -- -u
```

That writes every case whose output differs, not only the one you added, so read the diff before
committing it: any other case it rewrote is a change you had not accounted for. **Recording is
never how an existing expectation is brought up to date.** When an approved change alters what a
case produces, [the policy below](#when-a-change-is-meant-to-move-the-output) applies instead —
the npm expectations stay as they are and the comparison adapts. Either way, say in the pull
request which lines moved and why.

To add a package to the recorded registry, list its versions in
`packages/cli/e2e/conformance/__fixtures__/packages.json`, then:

```bash
node packages/cli/scripts/record-registry.mjs
pnpm exec oxfmt packages/cli/e2e/conformance/__fixtures__/registry
```

The suite itself makes no requests to npmjs. The recording script fetches only a version no fixture file
holds, and writes every recorded version back as it was. The suite replays the recorded versions
and nothing else, so a range resolves among them and a version published since cannot move a case.
Listing another version of a recorded package widens that set for every case: with `react@18.3.1`
listed, `react@^18.2.0` in `converging-specs` picks it. Read any snapshot that moves as the policy
below says. Pin each new spec to an exact version. A new case writes its own snapshot on its first
local run, with no `-u`.

#### When a change is meant to move the output

An approved change may alter what a run produces — the manifest gaining a version, `--json`
gaining a field, a new request the walk has to make. **Adapt what the suite compares; do not
re-record what it expects of npm.** The recorded expectations are the evidence that npm behaviour
did not drift while something else changed, and regenerating them to match new output spends
exactly the thing the suite is for.

**Which rule applies depends on which recording differs.** Each snapshot records four things:

| Recorded                                                    | Rule                                                                                                               |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `tree`: every file written, `bundle-manifest.json` included | **Frozen.** A difference means the change is wrong, unless the change exists to make it                            |
| `requests`: every URL fetched, and how often                | **Approved.** The pull request lists each difference and explains it, and the difference lands when it is approved |
| `stdout` and `stderr`: the `--json` summary and the text    | **Approved,** case by case, on the same terms                                                                      |

A difference in `requests`, `stdout` or `stderr` is not wrong by default and is not accepted by
default. In `requests`, explain a change in which URLs are fetched before a change in how often.
A URL that appears, disappears or moves to another registry may be a degradation. Fewer requests
are not assumed better. A skipped fetch that reused the wrong package is a defect, and an
unchanged `tree` shows that no package was swapped.

An approved difference changes the lines the pull request lists and no others. The `tree` in the
same snapshot stays as recorded.

So, for a change of that kind:

- **Keep every npm fact compared as strictly as it is now** — package selection, the reason each
  package is present, file paths and names, URLs, hashes, reported sizes, totals. Map an old
  representation and a new one onto those same facts rather than relaxing either. The suite
  still compares how often each URL is fetched exactly, and a difference there follows the table.
- **Assert the new shape separately.** A new field, a new file list, a new kind of request gets its
  own assertions, including that it agrees with the fields it duplicates. Exclude only the specific
  approved addition from the older comparison, by name.
- **Never widen a comparison to make output pass.** Partial matching, filtering unknown fields,
  ignoring a file, or a layer of indirection that compares less than this one does are all ways of
  keeping the suite green while it stops holding anything.

Whatever the change, the suite has to keep failing on: a package appearing or disappearing from a
closure, a file missing or renamed, a wrong hash, a size reported that the file on disk does not
have, and a file downloaded twice. Check that by mutation, in the pull request that makes the
change.

**In practice this is a small edit to `e2e/conformance/describe.ts`,** and where a recorded input
genuinely has to change, a hand edit to the fixture file that has to change. Neither script is
involved:

- `-u` rewrites the expectations, which is the thing being preserved.
- `record-registry.mjs` adds what the fixtures lack and keeps what they hold. Deleting a fixture
  file, or a version in one, to record it afresh is what this rules out. A recorded packument
  holding a floating range — `csstype: "^3.0.2"` — resolves to whatever is published on the day it
  is fetched, so a fresh recording can change a closure, and then every case that closure appears
  in, for a reason that has nothing to do with the change being made.

Reaching for either is the mistake this section exists to prevent. If an approved change seems to
require one, that is the point to stop and say so in the pull request.

### PyPI fixtures

`packages/pypi/test/fake-index.ts` supplies an HTTP client so the real backend negotiates
formats, follows sidecars and reads ranges without a network. A listed file with missing
fixture bytes is a test setup error. To extend the index, add entries to
`packages/pypi/test/__fixtures__/projects.json`, run `node packages/pypi/scripts/record-index.mjs`
and format changed JSON only. Preserve recorded entries, serials and binary sidecar bytes.
When changing the PEP 440, PEP 508 or environment tables, run the corresponding
`check-*-table.py` in `packages/pypi/scripts` against Python's `packaging`. CI uses the
recorded answers.

### Changesets and release documentation

**Add a changeset** with `pnpm run changeset` for any change a consumer of a published package would
notice, including changes to exported symbols' doc comments, which appear in the generated API
reference on the site. Changes that only touch tests, notes or repository metadata need none.

Read the pending entries in `.changeset/` first. An entry tells a package's users what changes for
them since that package's last release or, for a package that has not shipped, what its first
release includes. When you change, fix or revert unreleased work, revise, fold or delete its pending
entry, so that no entry describes a state that never shipped.

Every package a changeset names gets the whole body in its changelog. Name several packages only
when the same text suits all of their users. Otherwise split the entry, or fold each part into that
package's pending one. An entry may mention a package that its own package depends on, but not one
that depends on it.

On `next`, "last release" means the latest stable release, and entries use the package names readers
install. Put the comparison version in the pull request only. Attribute a command change to the package
that installs the command, and keep shim entries specific to the shim. See the
[ecosystems release gates](notes/documentation.md#ecosystems-release).

When an export moves to another package, cover both sides. The old package's entry gives the new
import path, even when the new package depends on the old one, but leaves out the new package's other
changes.

For a documentation release, follow [the edition workflow](notes/documentation.md#versioned-editions).
Each package keeps a shared changelog under `<package>/changelog.mdx` and independent versioned
snapshots under `<package>/versions/<semver>/`, alongside a live `versions/next/` edition whose
API pages stay generated. Run release capture in the release checkout before changing that
package's source again.

## Working on the code

`pnpm run dev` serves the docs site and the browser runner. `pnpm run cli` rebuilds `@packall/cli` and runs
the freshly built command:

```bash
pnpm run cli --dry-run esbuild@0.21.5
```

`pnpm run cli` runs inside a package script, which changes which registry it uses. When the registry
is what you are testing, run `node ./packages/cli/dist/bin/packall.js` instead. [`notes/traps.md`](notes/traps.md)
explains why, under "`npm_config_registry` outranks `--npmrc`".

To exercise all three entry points after `pnpm run build:p`, run these from the repository root.

```bash
node packages/cli/dist/bin/packall.js --experimental pypi ms@2.1.3 pypi:requests==2.32.3 --dry-run
node packages/npm/dist/bin/npmb.js ms@2.1.3 --dry-run
node packages/pypi/dist/bin/pypib.js requests==2.32.3 --python 3.12 --dry-run
```

The main entry of each package must stay importable in a browser: nothing that reaches for
`node:*` or `process`. [`notes/requirements.md`](notes/requirements.md) § NFR-2 states the rule
and where platform code goes instead.

## Where things are written down

- [`notes/`](notes/) holds the permanent [requirements](notes/requirements.md), [decisions](notes/decisions.md),
  [traps](notes/traps.md) and [documentation workflow](notes/documentation.md). Read `traps.md` before changing archive naming, timeouts or the
  terminal.
- [`.agents/skills/`](.agents/skills/) holds the coding conventions: TypeScript, React, codebase
  structure and documentation.
- Most comments in the source explain a constraint or a workaround. Keep them when you edit the
  code around them.
