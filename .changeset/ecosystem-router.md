---
"@packall/cli": minor
"@packall/core": minor
---

A spec can name its ecosystem with a prefix: `npm:react` is npm's `react`, and it is the same
spec as `react`. Only the first `:` counts, and only before a known ecosystem id, so `workspace:`,
`file:`, `git+https:` and URLs read as they did. The prefix works for positional specs, `--spec`,
lines of a `--file` spec list and `--force-spec`.

Two new flags: `--ecosystem`/`-e` names the ecosystem of specs without a prefix, and accepts only
`npm` for now. `--spec`/`-s` passes a spec by name, exactly as a positional one, and repeats.

`@packall/core` exports `makeEcosystems`, which builds the router, with `splitEcosystemPrefix`,
`EcosystemId`, `EcosystemIds` and the `Ecosystem` and `Ecosystems` types. `parseSpec` and
`parseSpecs` read the prefix, and `parseSpecs` and `InputFileOptions` take an optional router.
`PackageSpec` gains `ecosystem`, set only when a spec names an ecosystem other than the run's
default.
