---
"@packall/web": patch
---

The runner's Configure view lists core flags and plugin flags separately. Core and Plugins
each show how many flags are set, and a lit square marks every group or plugin with a change.
Each plugin shows its own flags, the core flags it reads, its description, kind and version. A
beaker marks experimental plugins and settings. Preview deployments label the site build Next or
Preview beside the version. Plugin flags no longer dim when no spec uses their plugin.

Each plugin lists its own manifest and lockfile flags first, and Core > Input links to them. Its side panel lists `--registry` among the core flags it reads.
The tabs stay in view while the flags scroll. The CLI reference lists `--prod` under Selection.
Flags whose values take an ecosystem prefix carry an `{eco}:` tag, and the Packages label carries
the same tag in place of its paragraph.

The command and shared links spell every plugin flag with its prefix, such as `--npm:file` and
`?npm:optional`, so they mean the same whichever ecosystem is the default. Links that use the
old flat spellings still open.

The side rail's counts and buttons end on one edge, and its empty Artifacts note matches the
size of the other notes. The note that a refresh keeps the command but clears attached
files and artifacts sits under the actions, beside Share.
