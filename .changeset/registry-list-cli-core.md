---
"@packall/cli-core": minor
---

- `--registry` is a repeatable flag, so `Config.registry` is the list of values as typed.
  `Config.registryFallback` is new.
- `CommandEcho.registries` replaces `registry`, and `CommandEcho.registryFallback` is new.
- A plugin's `backend(run)` receives the `--registry` values for its ecosystem. A value whose
  prefix names another plugin of the command is not used, and the run warns about it.
