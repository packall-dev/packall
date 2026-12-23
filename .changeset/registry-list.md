---
"@packall/cli": minor
"@packall/npm": minor
---

**Breaking: a bare `--registry <url>` no longer overrides the `@scope:registry` lines in your
`.npmrc`.** It replaces the default registry alone. To send every package to one registry, use
`--registry all=<url>`.

`--registry` is now repeatable, and `--registry @scope=<url>` sets the registry of one scope. With
`--registry-fallback`, a package its first registry does not know is asked of the next one. Leave it off
when a missing private name must not reach a public registry.
