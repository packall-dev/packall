---
"@packall/cli": patch
"@packall/npm": patch
"@packall/web": patch
---

`--wizard` now rejects a number with other text in it, asks for specs once, and skips the questions
for specs and repeatable flags already on the command line.
