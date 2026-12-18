---
"@packall/core": minor
---

**Breaking: a registry backend answers for the dependencies of one file.** `Registry.Service` has
`metadata(manifest, dist, registry)`, which says what one of a version's files declares about its
dependencies: `{ _tag: "Read", edges }`, or `{ _tag: "Unknown", reason }` when the file cannot
tell. Its result type is exported as `FileMetadata`. The walk follows the edges `metadata` returns
rather than `manifest.edges`, so a custom backend whose packument lists every version's
dependencies implements it as:

```ts
metadata: (manifest) => Effect.succeed({ _tag: "Read", edges: manifest.edges });
```

`Ecosystem.metadataFiles(manifest, environment)` names the files to ask about in an environment,
or `undefined` for none, in order, and the first a backend
can read gives the version's edges. Each file is asked about once per run, and again only after
asking failed. A version none of whose files can tell is walked with no dependencies, and the run
warns:

```
warning: The dependencies of docopt==0.6.2 could not be read, so none of them were bundled (docopt-0.6.2.tar.gz: its PKG-INFO is Metadata-Version 1.1, whose dependencies a build may change). Add them as specs if the offline install needs them.
```

A resolved package's `manifest.edges` holds the edges that were read.
