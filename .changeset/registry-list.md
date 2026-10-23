---
"@packall/cli": minor
"@packall/npm": minor
---

**Breaking: a bare `--registry <url>` no longer overrides the `@scope:registry` lines in your
`.npmrc`.** It replaces the default registry and nothing else. To send every package to one
registry, as `--registry <url>` did, write `--registry 'npm:*=<url>'`, or `--registry all=<url>`,
which needs no quotes.

`--registry` is repeatable, and an entry says which packages it is for:

| Entry                    | Asked for                                                                       |
| ------------------------ | ------------------------------------------------------------------------------- |
| `<url>`                  | every package whose scope has no registry of its own                            |
| `@scope=<url>`           | that scope's packages, ahead of every other registry                            |
| `*=<url>` or `all=<url>` | every package no `@scope=` entry claims, in place of the registries in `.npmrc` |

An entry may start with an ecosystem prefix, as a spec may: `npm:@acme=https://npm.acme.example`.
A value that is none of these fails the run before any request is made.

Each package gets an ordered list of registries. The `@scope=` entries for its scope come first.
The `*=` entries follow, or without any, `.npmrc`'s line for the scope and then the default
registry. Only the first registry on the list is asked.

The new `--registry-fallback` asks the next registry when one answers that it does not know the
package. A registry that rejects the request or cannot be reached still stops the run. The flag is
off by default because a private name missing from its registry would be asked of the next one,
which may be public.

A lockfile and the specs beside it share one answer for each package, so a package both name
comes from one registry.

Versions are never merged across registries. The first registry that knows a name serves every
version of it. When it holds no version the range accepts and the package had another registry to
ask, the error names the registry that answered.

Without `--registry-fallback`, the run warns about an entry that sits behind another for the same
packages, because it can never be asked. It warns about a bare entry beside a `*=` entry either
way.

`--rewrite-tarball-host` fetches a tarball from the registry that answered for its package. The
command a run prints to reproduce itself carries every `--registry` as it was typed, with a URL's
credentials shown as `<redacted>`, and `--registry-fallback`. Warnings, and the error naming a
`--registry` value that cannot be read, redact them the same way. Bundles and their manifests are
unchanged.
