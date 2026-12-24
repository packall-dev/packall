# @packall/npm-native

Use an installed manager to pin npm dependencies and Packall to download the original
registry archives. This experimental plugin runs through `@packall/host`. The `packall` command
and the browser runner do not include it.

## Try a bundle

Build once in a checkout with dependencies installed. Run any example with the selected
tool on PATH, registry access and a fresh output directory.

```sh
pnpm exec turbo run build --filter=@packall/npm-native
node packages/npm-native/examples/bundle.mjs npm ../offline-npm
node packages/npm-native/examples/bundle.mjs pnpm ../offline-pnpm
node packages/npm-native/examples/bundle.mjs bun ../offline-bun
node packages/npm-native/examples/bundle.mjs upm ../offline-upm
```

Each example resolves `is-odd@3.0.1`, which calls `is-number@6.0.0`. The directory layout
contains both original archives, the files report and import instructions.

```text
offline-npm/
├── is-odd/-/is-odd-3.0.1.tgz
├── is-number/-/is-number-6.0.0.tgz
├── bundle-files.json
└── IMPORT.md
```

Import the archives into your restricted network's npm registry. For this small example,
you can also transfer the directory and create this consumer `package.json` inside it.

```json
{
	"private": true,
	"dependencies": { "is-odd": "file:is-odd/-/is-odd-3.0.1.tgz" },
	"overrides": { "is-number": "file:is-number/-/is-number-6.0.0.tgz" }
}
```

```sh
npm install --offline --cache=./empty-cache --ignore-scripts --no-audit --no-fund
node -e "console.log(require('is-odd')(3))"
```

The call should print `true`. Run `node packages/npm-native/test/smoke.mjs` with all four
tools installed to repeat this test. Preparation needs network access. Each npm consumer
starts with an empty cache and the test fails on any connection to its registry listener.
UPM rejected the local override for `is-number`, so npm consumes UPM's archives too.

## Configure a host

[The example](examples/bundle.mjs) registers `npmNativePlugin` alongside npm and PyPI,
sets the alias `npm-n`, and supplies `layerManagerRunner` from `@packall/npm-native/node`.
The main entry uses Effect services. Only the Node layer launches executables.

```js
host.bundle({
	specs: ["npm-n:@babel/core@^7", "npm-n:is-odd@latest"],
	options: {
		"npm-native": { manager: "pnpm", arg: ["--prefer-offline", "--fetch-retries=2"] },
	},
	experimental: ["npm-native"],
	report: "files",
	layout: Layout.Dir,
	outDir: "../archives",
});
```

### Choose a manager

Set `manager`, or omit it to use the first of these that applies:

1. The project's `packageManager` field.
2. Its lockfile. Set `manager` if several lockfiles coexist.
3. `pnpm-workspace.yaml`, which selects pnpm.
4. The first of npm, pnpm, Bun and [UnJS UPM](https://github.com/unjs/upm) on PATH.

A selected manager must be installed.

| Manager | Fresh resolution                               | Pinned input                                    |
| ------- | ---------------------------------------------- | ----------------------------------------------- |
| npm     | `install --package-lock-only`                  | `package-lock.json` or `npm-shrinkwrap.json`    |
| pnpm    | `install --lockfile-only`                      | `pnpm-lock.yaml`                                |
| Bun     | `install --lockfile-only --save-text-lockfile` | text `bun.lock`                                 |
| UPM     | `lock`                                         | `upm.lock` v1 with registry pins in one project |

Packall cannot read a `pnpm-lock.yaml` that holds two YAML documents. pnpm 12 writes one for a
project with a `packageManager` field, so a fresh run and a pinned run both fail there.

Yarn is unsupported. Setting `manager` in a Yarn project resolves it fresh, without the pins in
`yarn.lock`.

### Choose what to bundle

Each registration takes one of these:

- **Package specs.** Use distinct npm names with tags, ranges or exact versions.
- **A project,** such as `npm-n:.` or `npm-n:./packages/web/package.json`. Packall copies the
  manifests to a temporary directory and generates a fresh lock with scripts disabled. An existing
  lockfile helps identify the manager but does not pin the run. A workspace member selects only its
  own dependencies. pnpm reads members from `pnpm-workspace.yaml`, npm and Bun from `package.json`.
- **A lockfile,** such as `npm-n:./pnpm-lock.yaml`. Packall uses the versions it pins for every
  workspace member, without running a manager. It takes no `arg` entries.

Another registration can add to the same run. With npm registered as in the example,
`npm-n:./pnpm-lock.yaml ms@2.1.3` bundles the lock's graph and `ms`.

A fresh run copies no source files, so it stops before the manager starts if a project has:

- A dependency on a local path or tarball, or a `file:`, `link:` or `portal:` dependency. With npm,
  pass the project's lockfile. A pnpm or Bun lockfile leaves out the registry packages that only a
  local package depends on, so list those as separate specs.
- Patched dependencies. Pass the project's lockfile.
- pnpm hooks, from `.pnpmfile.cjs`, `.pnpmfile.mjs` or a `pnpmfile` setting. Pass `pnpm-lock.yaml`.
- A pnpm `lockfileDir` setting. Pass the `pnpm-lock.yaml` in that directory.

### Pass flags to the manager

Give each flag its own `arg` entry, with values as `--key=value`. Repeated flags keep their order.
Write flag names in full, because Packall rejects abbreviations of the flags it reserves. It also
rejects positional arguments, `--`, dry runs, and flags that redirect the workspace or change
lifecycle scripts or lock generation. On Windows it also rejects shell metacharacters. Pass only
flags you trust, and no credentials, because other processes may see them.

### Match the registries

The manager gets the `registry`, `@scope:registry` and `//host/:` lines from the project's `.npmrc`,
or from the current directory's for package specs. It gets no other `.npmrc` setting. Packall removes
its copy after the run.

Packall downloads through its own npm settings (`registries`, `npmrc` and `rewriteTarballHost`),
which the manager does not see. Point both at the same registry. Packall checks each download against
the hashes the registry advertises and records the result in the files report.

The npm `optional` and `peer` settings and the host's production and platform filters apply to the
pinned graph.

### Read a failure

If a manager fails, a warning gives its exit code and any error code it printed. The rest of its
output can hold credentials, so run the manager yourself to see it.

## Resource limits

Packall stages downloaded archives in memory. Allow room for the full set of archives or
split large requests. The manager has no automatic deadline. Interrupt the host Effect to
cancel the child process and release its temporary directory.
