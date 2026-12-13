---
"@packall/web": patch
---

The `@packall/plugin` overview shows how a plugin declares its settings with `Setting`, spreads and
overrides a preset, and receives `RunInputs`: the harness options every plugin shares, and its own
decoded settings. The `@packall/host` overview shows `projectRunInputs`, which builds those inputs
for one registration. The API reference lists each member of a namespace export, such as
`Setting.String` and `Setting.decode`, under its own heading.
