---
"@packall/cli-core": patch
"@packall/cli": patch
"@packall/npm": patch
"@packall/pypi": patch
---

Parser errors omit URLs supplied as invalid values or joined to an unknown flag.
Text errors, warnings and retry messages mask URL credentials, queries and fragments.
When you omit package inputs, the suggested commands use the selected ecosystem's
package and manifest. The summary names the destination even when every requirement was
skipped and nothing was written.
