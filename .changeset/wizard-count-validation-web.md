---
"@packall/web": patch
---

The browser terminal's `--wizard` rejects non-numeric count entries with an inline retry prompt,
omits the duplicate trailing `Spec count` prompt, and skips prompts for specs or repeatable flags
already given on the command line.
