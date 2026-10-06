---
"@packall/cli": patch
"@packall/core": patch
"@packall/registry-npm": patch
---

A package is no longer left out when a required dependency on it follows an optional one. The
walk asked for each name and range once. If the first to ask was an optional dependency that
`--platform` narrowed away, or one that could not be resolved, a later required dependency on the
same name and range was skipped with it, and the run reported success.

Now a required dependency is judged on its own. One that `--platform` had only dropped along an
optional edge is bundled, and one that cannot be resolved fails the run. Bundles that did not meet
this case are unchanged.
