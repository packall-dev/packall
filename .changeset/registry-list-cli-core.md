---
"@packall/cli-core": minor
---

- `--registry` is a repeatable flag, so `Config.registry` is the list of values as typed.
  `Config.registryFallback` is new.
- `CommandEcho.registries` replaces `registry`, and `CommandEcho.registryFallback` is new.
- A plugin's `backend(run)` receives the `--registry` values for its ecosystem. A value for an
  ecosystem the run bundles no package from is not used, and the run warns about it.
- `redactCredentials` shows the credentials of every URL in a line of text as `<redacted>`, as
  the echoed command and the `--registry` warnings print them.
