# Contributing

Issues and merge requests are welcome on [GitLab](https://gitlab.com/yelev/packall). For a
security vulnerability, follow [SECURITY.md](SECURITY.md) instead. Everyone taking part is
expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Setup

You need Node (`^22.18`, `^24.11` or `>=26`) and Corepack, which provides the pnpm version pinned in
`package.json`.

```bash
corepack enable
pnpm install
```

Run every command from the repository root, through pnpm.

## Before you open a merge request

```bash
pnpm verify
```

This runs `check`, `test`, `lint` and `fmt:check` in that order, stopping at the first failure,
and it is the same command CI runs. Lint warnings do not fail it, but the tree has none, so do not
add any.

If `fmt:check` fails, format only the files you changed with `pnpm exec oxfmt <path>…`, then read
the diff: the formatter also sorts imports.

`pnpm verify` does not generate the API reference. If you change a package's `exports`, also run
`pnpm exec turbo run docs:gen --filter=@packall/web`: a new subpath needs a description in
`apps/web/scripts/api-reference.mjs`, and the site build fails without one.

### The conformance snapshots

`packages/cli/test/conformance` runs the real command over a table of pinned specs, against
recorded packuments rather than a network, and records what each run produced: the requests it
made, the printed summary, `--json`, and every file in the output tree. `pnpm verify` runs it;
`pnpm exec turbo run conformance` runs it alone.

**A snapshot that moves unasked is a defect, not a stale fixture.** Whatever changed, changed what
a user receives. When the move is intended, re-record it and say in the merge request which lines
moved and why:

```bash
pnpm exec turbo run conformance -- -u
```

To add a package to the recorded registry, list its versions in
`packages/cli/test/conformance/__fixtures__/packages.json`, then:

```bash
node packages/cli/scripts/record-registry.mjs
pnpm exec oxfmt packages/cli/test/conformance/__fixtures__/registry
```

That script is the only thing here that talks to npmjs.

**Add a changeset** with `pnpm run changeset` for any change a consumer of a published package would
notice, including changes to exported symbols' doc comments, which appear in the generated API
reference on the site. Changes that only touch tests, notes or repository metadata need none.

## Working on the code

`pnpm run dev` serves the docs site and the browser runner. `pnpm run cli` rebuilds `@packall/cli` and runs
it from source:

```bash
pnpm run cli --dry-run esbuild@0.21.5
```

`pnpm run cli` runs inside a package script, which changes which registry it uses. When the registry
is what you are testing, run `node ./packages/cli/dist/bin.js` instead. [`notes/traps.md`](notes/traps.md)
explains why, under "`npm_config_registry` outranks `--npmrc`".

The main entry of each package must stay importable in a browser: nothing that reaches for
`node:*` or `process`. [`notes/requirements.md`](notes/requirements.md) § NFR-2 states the rule
and where platform code goes instead.

## Where things are written down

- [`notes/`](notes/) holds the permanent documentation: requirements, decisions, traps, and how
  the docs are organised. Read `traps.md` before changing archive naming, timeouts or the
  terminal.
- [`.agents/skills/`](.agents/skills/) holds the coding conventions: TypeScript, React, codebase
  structure and documentation.
- Most comments in the source explain a constraint or a workaround. Keep them when you edit the
  code around them.
