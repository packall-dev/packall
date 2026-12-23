---
"@packall/cli": patch
"@packall/npm": patch
"@packall/web": patch
---

The `npm publish` command in `IMPORT.md` and the import guides now imports the whole bundle, and exits
with a nonzero status if any tarball failed. It used to skip prereleases, the lower of two versions,
packages that ask for provenance and most `--layout flat` files.

The command publishes under the `bundled` tag, so `latest` may stay on an older version. The importing
guide shows how to move it. To complete an earlier import, run the new command over the same bundle.
