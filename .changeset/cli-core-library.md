---
"@packall/host": minor
---

`@packall/host/cli` provides the shared command factory, flag descriptors, input readers,
prompts, progress renderer and summary formatters. Import these APIs from `@packall/host/cli`.
`formatError` preserves the backend's advice when it labels a failure.
On Node, `main` in `@packall/host/node` runs a command with the layers from `@packall/host/node`.
