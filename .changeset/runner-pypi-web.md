---
"@packall/web": patch
---

The browser runner has `pypib`, which reaches PyPI through the same backend and transport as
`packall --experimental pypi -e pypi`, and its welcome lists it. The form tags each flag one
ecosystem owns with that ecosystem, and greys its name while the command bundles nothing from it,
by the rule the run uses. A greyed flag can still be set, and stays in the command. The form has a
manifest row for each ecosystem, each with its own lockfile control, whichever ecosystem is the
default. A file a run writes records the command that wrote
it under that command's own name, such as `pypib`. The PyPI overview says what the runner does
with PyPI, and that it reads no `pip.conf` or `.netrc`. The API reference documents
`prefixedEcosystemId`, `usedEcosystems`, `namedEcosystem`, `defaultPlugin` and
`bundleCommandInput`.
