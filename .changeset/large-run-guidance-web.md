---
"@packall/web": patch
---

A run in the browser runner stops downloading once its downloads pass half of the tab's 2.1 GB
filesystem. Every layout writes a second copy of the downloads before it finishes, and that copy is
usually about as large as they are, so such a run would almost always fail at the end. When a run
stops there, or fills the filesystem, the runner says how much the tab holds and offers three ways
out: narrow `--platform`, split the packages across several runs and delete each finished bundle
before the next, or run the same command on your machine with `npx`, quoted so bash, zsh and
PowerShell read every argument literally. The message no longer suggests `--layout single` to a run
that already uses it.
