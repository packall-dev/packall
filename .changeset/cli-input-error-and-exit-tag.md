---
"@packall/cli": patch
---

Input mistakes now print as `Input: …` instead of `Error: …`. This covers no specs, specs that don't parse, an unrecognised `--platform` value, specs combined with a lockfile, and a lockfile that can't be found, isn't one, or can't be chosen among several. Each one fails with the new exported `InputError`. A host that implements `Tty` now gets the failing error's `_tag` as `exit`'s second argument, so it can tell failures apart without reading their messages.
