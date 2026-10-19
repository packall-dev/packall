---
"@packall/cli": minor
"@packall/cli-core": minor
"@packall/core": minor
"@packall/npm": minor
---

A spec can name its ecosystem with a prefix: `npm:react` is npm's `react`, and it is the same
spec as `react`. Only the first `:` counts, and only before a known ecosystem id, so `workspace:`,
`file:`, `git+https:` and URLs read as they did. The prefix works for positional specs, `--spec`,
lines of a `--spec-file` and `--force-spec`.

Two new flags: `--ecosystem`/`-e` names the ecosystem of specs without a prefix, and accepts only
`npm` for now. `--spec`/`-s` passes a spec by name, exactly as a positional one, and repeats. The
command a run prints to reproduce itself writes a spec that starts with `-` as `--spec=<spec>`, and
`specArgument` in `@packall/cli-core` does the same for any caller. `Config.ecosystem` holds the
parsed `--ecosystem`.

**Breaking for library consumers: `@packall/core` no longer parses npm specs itself.** It exports
the abstract class `Ecosystem<EdgeMetadata, PackageMetadata>`, which each ecosystem extends. Its
members are `id`, `parseSpec`, `formatPackage`, `readInputFile` and `lockfiles`, seven methods the
walk calls and five that lay out a bundle. It also exports `makeEcosystems`, which composes
ecosystems into a router, an `Ecosystems`. `parseSpec` and `parseSpecs` take that router as their
second argument, and `parseSpec` returns a `Result` rather than throwing. A spec's `raw` is now the
input exactly as given. `splitEcosystemPrefix` is exported, and `PackageSpec` gains `ecosystem`, set
only when a spec names an ecosystem other than the run's default.

`@packall/npm` exports `NpmEcosystem`, npm's implementation, and `validatePackageName`.
`new NpmEcosystem().parseSpec("react@18.2.0")` replaces a call to core's `parseSpec` with one
argument, and returns a `Result`.
