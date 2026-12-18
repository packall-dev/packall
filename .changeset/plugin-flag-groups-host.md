---
"@packall/host": minor
---

A plugin's `FlagDescriptor.group` can name a group of its own as well as a value of
`Setting.Group`, and `definePlugin` throws a `TypeError` for a name `Setting.validateGroup`
rejects. A qualified flag without a descriptor takes its setting's `Setting.withGroup`
before falling back to Registry or Selection. `--help` is unchanged.

**Breaking.** `FlagGroup` is no longer exported from `@packall/host/cli`. Import `Setting` from
`@packall/plugin` and use `Setting.Group` instead.
