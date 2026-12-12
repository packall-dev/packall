---
"@packall/cli-core": minor
---

`@packall/cli-core` provides the shared command factory, flag descriptors, input readers,
prompts, progress renderer and summary formatters. Import these APIs from `@packall/cli-core`.
`formatError` preserves the backend's advice when it labels a failure.
On Node, import `layerTransport` and `layerTty` from `@packall/cli-core/node`.
