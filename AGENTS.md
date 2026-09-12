# AGENTS.md

`packall` bundles npm packages and their complete dependency closure into tarballs that
install on a restricted network. pnpm workspace, Turborepo, Effect v4 (beta), TypeScript 7.

## Commands

Run these from the repo root. There is no `nub`, `npm run` or `yarn` here.

```bash
pnpm install
pnpm build       # turbo run build — tsdown emits JS, tsc emits .d.ts
pnpm check       # tsc -p per package; type-checks tests too
pnpm test        # vitest, per package through turbo
pnpm lint        # oxlint; must stay at 0 errors and 0 warnings
pnpm fmt         # oxfmt; `pnpm fmt:check` in CI
pnpm coverage    # vitest with v8 coverage
pnpm changeset   # record a release note
```

**Run `pnpm check` as well as `pnpm test`.** vitest strips types rather than checking them,
so a type error in a test file passes the test run and fails `check`.

**Use `pnpm cli` to drive the CLI from source.** Its `precli` hook rebuilds `@packall/cli`
first, so you are never running stale output, and it runs the built binary from the repo root
— which is what a relative `--out` will resolve against.

```bash
pnpm cli --dry-run esbuild@0.21.5
```

**Except when the registry is what you are testing.** `pnpm run` exports
`npm_config_registry`, which outranks `--npmrc` — so `pnpm cli` silently uses npmjs no matter
what `.npmrc` says. Run `node ./packages/cli/dist/bin.js …` for those. See
[traps.md](notes/traps.md).

## Releasing

**The version commit is yours to make.** Nothing bot-shaped has push access here, so the bump
is read and committed by hand and CI only publishes what follows from it:

```bash
pnpm changeset                 # while working, one per consumer-facing change
pnpm run version               # bump versions, write changelogs, consume the changesets
git commit -am "chore: version packages"
pnpm exec changeset git-tag
git push --follow-tags
```

`pnpm run version`, spelled out: bare `pnpm version` is pnpm's own command, which prints a
version table, leaves the changesets untouched and exits 0.

Pushing that to `main` runs `pnpm run release`, which builds through its `prerelease` hook and
then publishes whatever the registry does not already have — so a push with nothing to release
is a no-op. npm is authenticated over OIDC, so there is no token in the project and none to
rotate. Tagging is left to the step above, which is why the script passes `--no-git-tag`.

## Layout

| Package                 | Owns                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------- |
| `packages/core`         | The engine: resolution, closure walk, download, verification, layout, archiving. Knows nothing about npm |
| `packages/registry-npm` | The npm-protocol backend — the only code that talks to a registry                                        |
| `packages/cli`          | Argument parsing, flag descriptors, progress rendering, summaries                                        |
| `apps/web`              | Docs site and browser runner. Supplies layers and runs `@packall/cli` itself                             |

`Registry` is a service with three operations — `preflight`, `packument`, `download` — and
everything downstream is written against it. That seam is why the whole engine can be tested
against an in-memory registry with no network.

## Three things that cost real time here

**`@packall/core`'s main entry must stay browser-safe.** Anything reaching for `node:*` lives
behind the `/node` subpath export — `@packall/core/node`, `@packall/registry-npm/node`. The
same rule applies to new modules: if it imports `node:os`, `node:crypto` or `process`, it does
not belong on the main entry. The browser runner imports the main entry, so a Node-ism there
is a build that succeeds and a page that throws.

**The API reference is generated and gitignored.** `apps/web/scripts/api-reference.mjs` is
turbo's `docs:gen` task, which `dev` and `build` both depend on, so it is always current. Do
not commit `content/docs/api/`, and do not hand-edit it — it is walked off each package's
barrel through the type checker.

**A nested `.oxlintrc.json` replaces the root config for its subtree rather than merging with
it, and `extends` carries `rules` but not `plugins`.** `apps/web/.oxlintrc.json` has to
restate the root's plugin list by hand; when you add a plugin at the root, add it there too.
After any lint-config change, probe it — write a deliberate violation and confirm it fails.

## Conventions

The house rules live in `.agents/skills/` and are not restated here. Read the relevant one
before writing code: `typescript-conventions`, `react-conventions`, `codebase-structure`,
`documentation`.

Points those skills make that the tree currently holds to everywhere, so a violation is drift
rather than precedent:

- No `enum`, no non-null assertions, no `interface` outside generated code.
- Files are `kebab-case`. Barrels live at unit roots only, never in a subdirectory, and
  nothing imports through its own barrel.
- Millisecond identifiers end in `Ms`, not `Millis`.
- Prefer Effect's own primitives — `Schedule`, `Schema`, `Duration` — over hand-rolled
  equivalents. `retry.ts` is the worked example of getting this wrong and then right.

## Notes

`notes/` is permanent documentation, four files:

- `requirements.md` — what the tool must do, and what must hold.
- `decisions.md` — what was settled, and what the alternative was.
- `traps.md` — bugs that were expensive to find. **Read this before changing archive naming,
  timeouts, or anything in the terminal.**
- `documentation.md` — how the docs are organised and what generates what.

Comments in this codebase are mostly traps and contracts rather than descriptions. Do not
strip them to "clean up"; a comment explaining why code is shaped as it is stays.
