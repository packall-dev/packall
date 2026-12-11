---
"@packall/cli-core": minor
---

`usedEcosystems(input, chosen, specEcosystems, readsLockfile)` gives the ids of the ecosystems a
run of a command bundles from, as the run decides which backends to build. `namedEcosystem(input,
spec)` reads the ecosystem a spec as written names, and `defaultPlugin(input, chosen)`, now
exported, gives the plugin of a spec that names none.
