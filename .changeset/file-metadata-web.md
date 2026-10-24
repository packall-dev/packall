---
"@packall/web": patch
---

The API reference documents `Registry.Service.metadata`, `FileMetadata` and
`Ecosystem.metadataFiles`, and says a manifest's `edges` are empty where a registry publishes
dependencies per file and hold the edges read in a resolution. The API overview names `metadata`
among `Registry`'s operations. `@packall/pypi`'s pages document how `PypiEcosystem` selects a
dependency's version and which dependencies it follows, how the backend reads a file's
dependencies, and `PypiEdgeMetadata`, `PypiPackageMetadata` and `ProjectPage`.
