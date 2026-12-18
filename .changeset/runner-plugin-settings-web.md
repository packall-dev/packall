---
"@packall/web": patch
---

The runner's Configure view has two tabs, Core and Plugins. Core lists the flags every run reads,
in groups. Plugins has a tab for each plugin with its own flags, manifest and lockfile first, and
a panel with its description, kind, version and the core flags it reads, such as `--registry`
and `--prod`. A plugin's flags sit in sections, one for each group, that collapse from their
headings. Each tab and each collapsed section shows how many of its flags are set. A beaker marks
experimental plugins and settings, and Core > Input links to each plugin's manifest and lockfile
flags. The tabs stay in view while the flags scroll. Preview deployments label the site build
Next or Preview beside the version.

The command and shared links spell every plugin flag with its ecosystem, such as `--npm:file`
and `?npm:optional`, so they mean the same whichever ecosystem is the default. Links with the
earlier spellings, such as `?file=` and `?optional=`, still open. Flags whose values take an
ecosystem prefix carry an `{eco}:` tag, and so does the Packages label; its tooltip gives the
rule. The CLI reference lists `--prod` under Selection, and each plugin's flags by group in a
Plugin flags section.

The note under the runner's actions says that a refresh restores only the settings in the URL
and clears files and artifacts.
