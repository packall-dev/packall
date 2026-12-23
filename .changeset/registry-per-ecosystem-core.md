---
"@packall/core": minor
---

**Breaking: the engine reaches registries through `Registries`,** one backend for each ecosystem.
Wrap a `Registry` layer as `layerRegistries({ [ecosystemId]: backendLayer })`.

A custom `Registry` changes too. `candidates(name)`, an ordered and non-empty list, replaces
`registryFor(name)`. `packument` and `download` take the registry to ask as their last argument, and
`download` takes the file before it. The new `metadata` returns one file's dependencies:

```ts
metadata: (manifest) => Effect.succeed({ _tag: "Read", edges: manifest.edges });
```

Set `registryFallback` to ask the next candidate when a registry does not know a package.
