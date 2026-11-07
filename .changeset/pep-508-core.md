---
"@packall/core": patch
---

`PackageSpec.features` and `EdgeTarget`'s `features` hold what a spec or an edge asks of a package
beyond a version, such as the extras of a Python requirement. The walk expands a package once for
each set of features it is asked for, and hands them to `Ecosystem.followsEdge` as its second
argument and to `Ecosystem.formatSpec` as its third, so a spec prints with them. A caller of
`formatSpec` passes `[]` for a spec with none. `dedupeSpecs`
keeps specs with other features apart. `Ecosystem.requiresEdge` says whether a followed edge that
cannot be resolved stops the walk, and by default one that is not `optional` does. `Edge.optional`
says what the edge declares.
