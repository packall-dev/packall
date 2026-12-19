---
"@packall/cli": patch
"@packall/npm": patch
"@packall/web": patch
---

The `npm publish` command in `IMPORT.md` and the import guides now imports the whole bundle, and
exits with a nonzero status if npm failed to publish any tarball. Before, it could report success
after leaving packages out:

- With `--layout flat`, npm read most file names as package names and did not publish the files.
- In every layout, npm refused prereleases, the lower of two versions of one package, and packages
  whose `publishConfig` asks for provenance.

The command publishes under the `bundled` tag, so a registry that already holds an older version may
keep `latest` on it. The importing guide shows how to move the tag.

To complete an earlier import, run the new command over the same bundle. npm refuses the versions
already there, so the command fails, but it adds the rest.
