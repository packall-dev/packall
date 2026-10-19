---
"@packall/web": patch
---

The API reference has a page for `@packall/cli-core`, and the npm backend's pages are under
`@packall/npm`, with pages for `@packall/npm/command` and `@packall/npm/node`. `@packall/cli`
documents `packall`'s own exports, and the changelog has pages for `@packall/npm` and
`@packall/cli-core`.

npm's `package.json` and lockfile readers, version selection, dependency ranges, platform
matching, edge kinds, registry paths, flat file names, import guide text and SRI parsing are
documented under `@packall/npm`, where they were under `@packall/core`. `@packall/core`'s pages
show a manifest's `edges` and `metadata`, a dist's `hashes`, and the methods an `Ecosystem`
answers during the walk and when a bundle is laid out.

The install instructions say what `npmb` is and that `@packall/npm` installs it, and the privacy
page names both packages that install a command.
