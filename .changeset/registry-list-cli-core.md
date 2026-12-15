---
"@packall/host": minor
---

- `--registry` is a repeatable flag, so `Config.registry` is the list of values as typed.
  `Config.registryFallback` is new.
- `CommandEcho.registries` replaces `registry`, and `CommandEcho.registryFallback` is new.
- A plugin declares its registry setting with `registrySetting`. The command routes values to
  that setting and warns when a value names an ecosystem the run bundles no packages from.
- `redactCredentials` shows the credentials of every URL in a value as `<redacted>`, as
  the echoed command and the `--registry` warnings print them.
