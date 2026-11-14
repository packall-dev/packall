---
"@packall/core": minor
---

`Ecosystem.settleEnvironments` lets an ecosystem drop, for one root, environments the root was
resolved in, given the versions its closure holds in each as `EnvironmentClosure`s. It returns each
environment it leaves out with a reason, as a `LeftOutEnvironment`. The engine asks once the root
has been walked in every environment, and takes the root's versions and closure from the rest. When
it would leave out every one, the root keeps every one and the run warns with each reason. By default
none is left out, so npm resolves as before. A package then records only the environments a root
kept it in, and one no root kept leaves the bundle, with the warnings it raised and the reasons it
gave. `RootResolution.environments` and the manifest's `roots[].environments` name the environments
a root is bundled for, for an ecosystem with more environments than its one default. Code that calls `Ecosystem.metadataFiles` passes the environment as its second argument.

`Ecosystem.metadataFiles` takes the environment a version is walked in as its second argument, so a
version's edges can come from a file that installs there. `Ecosystem.manifestOptions` takes the
environments the run's roots of that ecosystem are bundled for, or every one in a run with none.
