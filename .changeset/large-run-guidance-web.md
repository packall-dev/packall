---
"@packall/web": patch
---

A run in the browser runner stops downloading once its downloads pass half of the tab's 2.1 GB
filesystem. Every layout writes a second copy of them before it finishes, so past that point no
layout can finish. The run, or one that fills the filesystem, then says how much the tab holds and
offers three ways out: narrow `--platform`, split the packages across several runs, or run the same
command on your machine with `npx`. The message no longer suggests `--layout single` to a run that
already uses it.
