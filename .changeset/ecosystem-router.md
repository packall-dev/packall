---
"@packall/cli": minor
"@packall/npm": minor
---

A spec can name its ecosystem with a prefix: `npm:react` is npm's `react`, and it is the same
spec as `react`. Only the first `:` counts, and only before a known ecosystem id, so `workspace:`,
`file:`, `git+https:` and URLs read as they did. The prefix works for positional specs, `--spec`,
lines of a `--spec-file` and `--force-spec`.

The new `--spec`/`-s` passes a spec by name, exactly as a positional one, and repeats. The command
a run prints to reproduce itself writes a spec that starts with `-` as `--spec=<spec>`.
