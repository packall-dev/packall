---
"@packall/cli": patch
"@packall/npm": patch
"@packall/web": patch
---

The `npm publish` command in `IMPORT.md` and the import guides passes `--tag bundled` and
`--no-provenance`. Without them npm refused prereleases, the lower of two versions of one package,
and packages whose `publishConfig` asks for provenance, and left them out of the registry. To
complete an earlier import, run the new command over the same bundle: npm refuses the versions
already there and adds the rest.
