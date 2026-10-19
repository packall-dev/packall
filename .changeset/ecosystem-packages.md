---
"@packall/cli": minor
"@packall/npm": minor
---

**Breaking for installs: `@packall/registry-npm` is now `@packall/npm`, and it installs `npmb`.**
`@packall/cli` installs `packall` alone. To keep both commands, install both packages:

```bash
npm i -g @packall/cli @packall/npm
```

`npmb`'s entry file is published as `@packall/npm/bin/npmb`.

**`@packall/npm` is `@packall/registry-npm` under a new name.** Replace the name in imports and in
`package.json`. Every export of `@packall/registry-npm` and `@packall/registry-npm/node` keeps its
name.
