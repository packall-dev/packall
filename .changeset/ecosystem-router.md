---
"@packall/cli": minor
"@packall/core": minor
"@packall/registry-npm": minor
---

A spec can name its ecosystem with a prefix: `npm:react` is npm's `react`, and it is the same
spec as `react`. Only the first `:` counts, and only before a known ecosystem id, so `workspace:`,
`file:`, `git+https:` and URLs read as they did. The prefix works for positional specs, `--spec`,
lines of a `--file` spec list and `--force-spec`.

Two new flags: `--ecosystem`/`-e` names the ecosystem of specs without a prefix, and accepts only
`npm` for now. `--spec`/`-s` passes a spec by name, exactly as a positional one, and repeats.

`@packall/core` no longer parses npm specs itself. It exports the `Ecosystem` class, which an
ecosystem implements with its `id` and `parseSpec`, and `makeEcosystems`, which composes
ecosystems into a router. `parseSpec` and `parseSpecs` take that router as their second argument,
and `InputFileOptions` requires it as `ecosystems`; `defaultInputFileOptions` is gone.
`splitEcosystemPrefix` is exported, and `PackageSpec` gains `ecosystem`, set only when a spec
names an ecosystem other than the run's default.

`@packall/registry-npm` exports `NpmEcosystem`, npm's implementation, and `validatePackageName`.
`new NpmEcosystem().parseSpec("react@18.2.0")` replaces a call to core's `parseSpec` with one
argument.
