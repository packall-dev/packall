# AGENTS.md

`packall` bundles npm and PyPI packages with their dependencies for installation on a restricted
network. pnpm workspace, Turborepo, Effect v4, TypeScript 7.

## Finishing a change

Done means `pnpm run verify` passes and `pnpm run lint` prints no warnings. Warnings do not fail
`verify`, and the tree has none. Format the files you changed with `pnpm exec oxfmt <path>`,
then read the diff: oxfmt also sorts imports.

`pnpm run knip` (unused files, exports, dependencies) and `pnpm run fallow` (complexity,
duplication and import boundaries this branch introduces against `origin/main`) are advisory:
CI runs them as jobs that cannot fail the pipeline. Read their findings as review input and fix
the ones that hold. Knip reads only the root `knip.jsonc`; a workspace's settings go under its path there.
An export Knip reports that has to stay carries `@knipignore <reason>` in its doc comment.

## Releasing

**The version commit is yours to make.** Nothing bot-shaped has push access here, so the bump
is read and committed by hand and CI only publishes what follows from it:

```bash
pnpm run changeset             # while working, once the pending entries are read
pnpm run version               # bump versions, write changelogs, consume the changesets
pnpm exec oxfmt packages/*/package.json apps/web/package.json
git commit -am "chore: version packages"
pnpm exec changeset git-tag
git push --follow-tags
```

`pnpm run version`, spelled out: bare `pnpm version` is pnpm's own command, which prints a
version table, leaves the changesets untouched and exits 0. `pnpm run version` rewrites each
bumped `package.json` in its own formatting, which fails `fmt:check` until oxfmt runs on them;
the diff on each should then be the version line alone.

The version commit rides on the pull request's branch before it merges; once the request has
merged, it goes to `main` through a pull request of its own.

Landing that on `main` runs `pnpm run release`, which builds through its `prerelease` hook and
then publishes whatever the registry does not already have — so a push with nothing to release
is a no-op. npm is authenticated over OIDC, so there is no token in the project and none to
rotate. Tagging is left to the step above, which is why the script passes `--no-git-tag`.

**`next` publishes nothing; the ecosystems release ships from it once, to `latest`.** It is cut from
`main`, carries `.changeset/pre.json` with the tag `beta`, and every ecosystems pull request
targets it; `main` keeps releasing stable versions and is merged into `next` regularly. CI's
`validate`, `knip` and both `install-smoke` matrices run on a push to `next`. `release` runs only
for `main`, and the `npm` environment that each trusted publisher names accepts only `main`.
**No `pnpm run version` commit lands on `next`:** the versions in the tree are the ones the
registry already has, and a version commit would write `-beta.N` prerelease versions that no
release publishes. A package new to `next` has a version the registry does not have, so it carries
`"private": true`, which `changeset publish` skips, until the release and its trusted publisher on
npmjs. `scripts/release-guard.mjs` stops `release` before a public package that depends on a
private one publishes. Once the [ecosystems release gates](notes/documentation.md#ecosystems-release)
are met, a release branch cut from `next` takes `changeset pre exit` and the version commit and
merges into `main` directly, for one `latest` release.

**A change on `main` is not finished until it reaches `next`.** Wait for `main`'s `release` job
to succeed, so `next` never carries a version the registry does not have. Then branch from
`origin/next`, merge `origin/main` with the message `chore: merge main into next`, and open a
pull request to `next`.

Before adding a changeset, read the pending ones in `.changeset/` and `CONTRIBUTING.md`, which says
which changes need one, what to compare against, and when to revise, fold, split or delete an entry
instead. A change to an exported symbol's TSDoc also needs a patch changeset for `@packall/web`,
because the generated API reference shows it.

## Layout

| Package                 | Owns                                                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `packages/core`         | The engine: resolution, closure walk, download, verification, layout, archiving. Knows nothing about npm              |
| `packages/npm`          | The npm-protocol backend, npm's spec, `package.json` and lockfile readers, and npm's plugin and `npmb`                |
| `packages/pypi`         | PyPI's package, laid out as `npm` is: the Simple API backend, PyPI's `Ecosystem`, its plugin and `pypib`              |
| `packages/npm-native`   | The experimental `npm-native` plugin: an installed manager pins the graph. Its `/node` layer runs that manager        |
| `packages/registry-npm` | `npm`'s old name: re-exports `@packall/npm` and `/node` until the name is deprecated on npm                           |
| `packages/plugin`       | The service contracts a host supplies to every plugin, such as `Transport`. Imports no host                           |
| `packages/host`         | Registration and execution, commands under `/cli`, browser transport under `/browser` and Node adapters under `/node` |
| `packages/cli`          | `packall`, the command built from every ecosystem's plugin                                                            |
| `apps/web`              | Docs site and browser runner. Supplies layers and runs the commands themselves                                        |

The engine reaches a registry only through the `Registries` service, one `Registry` for each
ecosystem, so engine tests run against the in-memory one in `packages/core/test/fake-registry.ts`.
`notes/requirements.md` § NFR-1 and § NFR-7 own both properties.

## Things that cost real time here

**Every package's main entry stays browser-safe.** Code that imports `node:*` or reads `process`
goes behind that package's `/node` subpath. The browser runner imports the main entries, so a
Node-ism there builds cleanly and throws in the page. The runner uses `@packall/host/browser`
and `@packall/host/cli`. Its shell and `@packall/cli` both import `@packall/npm/command` and
`@packall/pypi/command`. The browser-safety rule also covers `@packall/npm/plugin`,
`@packall/pypi/plugin` and the main entry of `@packall/npm-native`. Check those entry points
separately because the runner loads none of them.
`notes/requirements.md` § NFR-2 has the full rule.

**An ecosystem package's backend loads no CLI code.** In `@packall/npm` and `@packall/pypi`, only
`/command` and the `npmb` or `pypib` entry file load command code from `@packall/host/cli` or `@packall/host/node`, and only `/plugin`,
`/command` and those entry files import `@packall/plugin`. The main entry and `/node` import
neither, and `/plugin` imports no `@packall/host/cli`, so a program that only fetches from a
registry or runs through `@packall/host` never loads the CLI. `.fallowrc.json` states it in zones.

**On Windows, Fallow does not follow imports between workspace packages.** A cross-package
boundary violation passes locally and is reported on Linux, which is where CI runs. Imports
inside one package are checked on both.

**`pnpm run cli` rebuilds `@packall/cli` and runs the fresh build, except when the registry is
what you are testing.** `pnpm run` exports `npm_config_registry`, which outranks `--npmrc`, so
`pnpm run cli` silently uses npmjs no matter what `.npmrc` says. Run
`node ./packages/cli/dist/bin/packall.js …` for those. See [traps.md](notes/traps.md).

**Working API references are generated and gitignored** under each package's
`apps/web/content/docs/<package>/versions/next/api/`. Generation validates exports and writes API
pages for every package with a `versions/next/meta.json` root. Served editions are independent
package semvers plus `next` under `<package>/versions/<edition>`, alongside unversioned package
pages such as `<package>/changelog.mdx`. Semver snapshots are committed and immutable. Before
changing editions, read `notes/documentation.md` § "Versioned editions". Release capture copies a
package's `versions/next` tree to `versions/<semver>`, freezes flags and includes, rewrites `next`
links, and leaves `versions/next` editable.

**A new subpath export needs an entry in `subpathDescriptions`** in that script, or `docs:gen`
fails. `verify` does not run `docs:gen`, so after changing `exports` run
`pnpm exec turbo run docs:gen --filter=@packall/web`. `notes/documentation.md` § "Nothing is
stated twice" has the details.

**Preserve the frozen npm conformance baseline in `packages/cli/e2e`.** If a change is meant to
move the output, read [the conformance policy](CONTRIBUTING.md#when-a-change-is-meant-to-move-the-output)
before editing `packages/cli/e2e/conformance/describe.ts`. Re-recording replaces the expectations
that prove compatibility. Re-fetching a fixture can move a floating range and change unrelated cases.

**A nested `.oxlintrc.json` without `extends` replaces the root config for its subtree.** With
`extends`, `rules` and `overrides` carry down but `plugins` does not, so
`apps/web/.oxlintrc.json` restates the root's plugin list; add a new plugin in both. An override
for a path under `apps/web` goes in `apps/web/.oxlintrc.json`. After any lint-config change,
probe it: write a deliberate violation, confirm it is reported, delete it.

**A type assertion that has to stay carries `// oxlint-disable-next-line
typescript/consistent-type-assertions` on the line directly above the `as`,** which in a
multi-line expression is not the declaration line, with a comment saying what removing the
cast would cost.

## Conventions

The house rules live in `.agents/skills/`. Read the one that covers the code before writing it:
`typescript-conventions`, `react-conventions`, `codebase-structure`, `documentation`.

Lint reports these as errors: non-null assertions, `const enum`, file names that are not
`kebab-case`, default exports outside config files, and import cycles, which includes a module
importing its own barrel. As warnings, which pass `verify`: `interface`, and type assertions
other than `as const`.

No lint rule checks the following, and the tree holds to them everywhere, so a violation is
drift rather than precedent:

- Enums are `as const` objects. oxlint cannot flag a plain `enum`.
- Barrels sit at the root of a unit, never in a subdirectory.
- Loops over arrays are `for…of`. The lint rule for `Array.prototype.forEach` also flags
  `Effect.forEach`, so it is off.
- Millisecond identifiers end in `Ms`.
- Effect's own primitives — `Schedule`, `Schema`, `Duration` — over hand-rolled equivalents.
  `notes/decisions.md` § "Two smaller ones worth stating" tells how `retry.ts` got this wrong
  and then right.
- Task ordering is declared in `turbo.json`. A `pre*` script only orchestrates root scripts, as
  `precli` and `prerelease` do.
- Tests prefer in-memory layers, such as `fake-registry.ts` and `FileSystem.layerNoop`. A test
  that needs a real filesystem works in a unique directory under `os.tmpdir()` and removes it
  afterwards; test output never lands in the repository.

## Notes

`notes/` is permanent documentation, four files:

- `requirements.md` — what the tool must do, and what must hold.
- `decisions.md` — what was settled, and what the alternative was.
- `traps.md` — bugs that were expensive to find. **Read this before changing archive naming,
  timeouts, or anything in the terminal.**
- [`documentation.md`](notes/documentation.md) — how the docs are organised, what generates them and the [ecosystems release gates](notes/documentation.md#ecosystems-release).

**Comments follow four rules,** in `requirements.md` § "What lives here, and what lives in the
source": doc comments are the public contract and never cite `notes/`; code comments sit on the
line they explain; module headers default to none; requirements live in `notes/` with no
pointer from the source. A comment that guards a trap or a contract stays with its line, even
when it looks removable.
