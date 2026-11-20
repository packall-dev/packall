---
"@packall/cli": patch
---

Input mistakes now print as `Input: …` instead of `Error: …`. This covers no specs, specs that don't parse, an unrecognised `--platform` value, specs combined with a lockfile, and a lockfile that can't be found, isn't one, or can't be chosen among several. Each one fails with the new exported `InputError`, so a program that runs the command can tell these apart from other failures by their `_tag`.

The new `FailureReporter` reference is called once with each failure the command reports, just before it exits. A host that runs `@packall/cli` itself can provide one to learn why a run failed. It does nothing by default, and a reporter that throws can't hide the error from the terminal.
