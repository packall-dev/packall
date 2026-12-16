---
"@packall/cli": minor
---

**Breaking for installs: `@packall/cli` now installs `packall` alone.** To keep the `npmb`
command, install `@packall/npm` as well:

```bash
npm i -g @packall/cli @packall/npm
```

`packall --version` and bundle provenance use the version of `@packall/cli`, which can
differ from the versions of its ecosystem packages.
