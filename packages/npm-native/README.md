# @packall/npm-native

Use an installed manager to pin npm dependencies and Packall to download the original
registry archives. This private experiment runs through the programmatic host. Bare specs
still select the npm engine. The stock CLI and browser runner are unchanged.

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

Omit `manager` to use the project's `packageManager`, then its lockfile.
If neither provides a hint, `pnpm-workspace.yaml` selects pnpm. For workspace membership
and manifest copying, pnpm uses the YAML file and npm and Bun use `package.json`.
With no hint, Packall checks PATH for npm, pnpm, Bun and UnJS UPM in that order. A selected manager
must be installed. Set `manager` explicitly if several lockfiles coexist. Yarn is unsupported.
Setting `manager` in a Yarn project resolves it fresh, without `yarn.lock`'s pins.

| Manager | Fresh resolution                               | Pinned input                                    |
| ------- | ---------------------------------------------- | ----------------------------------------------- |
| npm     | `install --package-lock-only`                  | `package-lock.json` or `npm-shrinkwrap.json`    |
| pnpm    | `install --lockfile-only`                      | `pnpm-lock.yaml`                                |
| Bun     | `install --lockfile-only --save-text-lockfile` | text `bun.lock`                                 |
| UPM     | `lock`                                         | `upm.lock` v1 with registry pins in one project |

Use distinct npm package names with tags, ranges or exact versions. Alternatively, pass
one project path such as `npm-n:.` or `npm-n:./packages/web/package.json`. Packall copies
manifests into temporary storage and generates a fresh lock with scripts disabled.
An existing project lock helps identify the manager but does not pin this fresh run.
A member path selects its importer. Local source files stay behind, so a fresh run
stops before the manager starts if a manifest uses a local path or tarball, or a `file:`,
`link:` or `portal:` dependency, or declares patched dependencies. A pnpm project with a
`.pnpmfile.cjs`, `.pnpmfile.mjs` or `pnpmfile` setting stops too, and can pass its
`pnpm-lock.yaml` instead. For local packages, pass the project's lockfile with npm. A pnpm
or Bun lockfile passed directly leaves out the registry packages that only a local package
depends on, so list those as separate specs. With the standard npm registration,
`npm-n:./pnpm-lock.yaml ms@2.1.3` bundles the lock's graph and `ms`. Each registration
takes one project, so `ms@2.1.3` goes to npm, not `npm-n`.
Pass a lock directly, for example `npm-n:./pnpm-lock.yaml`, to use its pinned graph
across importers without running a manager. Direct locks take no extra arguments.

Supply trusted manager flags as individual `arg` entries. Use `--key=value` for values.
Repeated flags keep their order. Positional arguments, `--` and dry runs are rejected.
Packall reserves workspace redirection, lifecycle and lock generation options.
Windows command shims also restrict shell metacharacters. Avoid credentials in arguments
because other processes may see them. The scratch directory gets the `registry`,
`@scope:registry` and `//host/:` lines from the project's `.npmrc`, or from the current
directory's for package specs. Other settings stay behind, and the file is removed with the
directory. Packall's own npm settings (`registries`, `npmrc`, `rewriteTarballHost`) do
not reach the manager, so point both at the same registry. Packall checks downloads
against the registry's advertised hashes and records verification in the files report.
If a manager fails, a warning gives its exit code and any error code it printed. The rest of
its output can hold credentials, so run the manager yourself to see it.
The npm `optional` and `peer` settings and host production and platform filters apply to
the pinned graph.

## Resource limits

Packall stages downloaded archives in memory. Allow room for the full set of archives or
split large requests. The manager has no automatic deadline. Interrupt the host Effect to
cancel the child process and release its temporary directory.
