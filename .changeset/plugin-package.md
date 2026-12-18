---
"@packall/plugin": minor
---

**New package: `@packall/plugin`, the SDK for packall plugins.** `Plugin.make` declares a plugin
from its metadata, its settings and either the engine hooks or a manager hook. `Setting` builds
and decodes those settings. `Setting.withGroup` names the group a host lists a setting under: a
value of `Setting.Group`, or a name of the plugin's own. Each plugin receives its decoded settings
with the options every plugin in a run shares, as `RunInputs` and `HarnessOptions`. `Transport`
is the HTTP service a backend asks the host for. The package is browser-safe.
