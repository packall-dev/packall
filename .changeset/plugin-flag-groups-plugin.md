---
"@packall/plugin": minor
---

`Setting.withGroup` names the group a host lists a setting under. Use a value of
`Setting.Group` or a name of your own, which `Setting.describe` includes as `group`.
`Setting.validateGroup` rejects an empty name, a name longer than 32 characters, a space
at either end, or a `Setting.Group` value written in another case, such as `"Selection"`.
