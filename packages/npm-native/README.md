# @packall/npm-native

This private experiment runs an installed package manager on Node. The example registers
`npm-native` alongside the npm and PyPI engines. Bare specs still select npm. The stock CLI
and browser runner are unchanged.

## Try a bundle

From a checkout with dependencies installed, build once. Run any example with its manager on
PATH and registry access. Choose a fresh output directory outside a workspace.

```sh
pnpm exec turbo run build --filter=@packall/npm-native
node packages/npm-native/examples/bundle.mjs npm ../offline-npm
node packages/npm-native/examples/bundle.mjs pnpm ../offline-pnpm
node packages/npm-native/examples/bundle.mjs bun ../offline-bun
```

Transfer the entire output. In its directory, run the install command in `IMPORT.md`, then
`node -e "console.log(require('is-odd')(3))"`. It should print `true`. The call uses
`is-number`, a dependency of `is-odd`.

Run `node packages/npm-native/test/smoke.mjs` to exercise all three managers. Preparation uses
the network. Each install starts with an empty cache or store. A loopback listener refuses
registry connections and the test checks that the manager attempted none.
npm and pnpm also run with `--offline`. Bun uses only local directories and has no offline
flag in the tested version. For a fully disconnected trial, transfer the bundles to an
isolated machine with the managers already installed.

## Use the plugin

[The example](./examples/bundle.mjs) uses `Host.make` with `experimentalPolicy: "deny"`.
The prefix in `npm-native:is-odd@3.0.1` selects the plugin. Approval through
`experimental: ["npm-native"]` allows it to run. Set `options["npm-native"].manager` to
`"npm"` (default), `"pnpm"` or `"bun"`. Use `report: "files"`. Packall validates and
writes the joint project and its `bundle-files.json`. Use `dir` or `single` output.
The `flat` layout would separate files from their package directories, and `per-spec`
would split the project. Both layouts and planning are unsupported.

Supply distinct lowercase unscoped registry names with exact `major.minor.patch` versions.
The manager resolves transitive versions afresh on the producer's platform. No input
lockfile is read. The dependency tree must be flat, with one version per package at the
root of `node_modules`. Use unscoped JavaScript packages without symlinks or install
steps. The plugin disables lifecycle scripts and rejects nested dependency trees.
It copies installed files into `vendor/`, removes dependency lists, scripts and workspace
settings from the copied manifests and promotes every installed package to a local
`file:` dependency of the project. Use the same manager on both machines. Packages that
rely on their original manifest, peer isolation or native builds may not work.

If preparation fails, check the chosen executable on PATH and its registry configuration.
The manager runs in a temporary directory with the caller's environment and user settings.
Only import the plugin from `@packall/npm-native/node`. The main entry exports the setting
definition for discovery.
