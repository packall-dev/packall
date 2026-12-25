# @packall/npm

npm for packall. An npm-protocol `Registry` backend for `@packall/core`, and npm's
`Ecosystem`: its spec syntax, its `package.json` and lockfile readers, and its rules for
versions, dependencies and platforms. The backend works with the public npm registry and
npm-compatible registries such as Artifactory, Nexus, Verdaccio, and GitHub Packages.

The package also installs `npmb`, a command that bundles npm packages only.
[`@packall/cli`](https://www.npmjs.com/package/@packall/cli) installs `packall`, which bundles
from every ecosystem packall supports.

## Install

```bash
npm install -g @packall/npm      # the npmb command
npm install @packall/npm @packall/core effect   # the library
```

This package was published as `@packall/registry-npm` up to 0.6.2. Replace `@packall/registry-npm`
with `@packall/npm` in imports and `package.json`. Every export of `.` and `/node` keeps its name.
`@packall/registry-npm` re-exports this package under the old name, including its `/node` entry.

## npm as a plugin

`@packall/npm/plugin` is npm as a browser-safe `@packall/plugin` engine plugin for `@packall/host`:
`npmPlugin`, its reusable scoped settings preset `npmSettings` (`optional`, `peer`, `registries`,
`npmrc` and `rewriteTarballHost`), and `Npmrc`. `Npmrc` is also exported from `@packall/npm`, and
`layerNpmrc` in `@packall/npm/node` supplies it on Node.

## npm in a command

`@packall/npm/command` is what a packall command needs from npm: `npmPlugin`, its flags as
`npmDescriptors`, `Npmrc` and `npmbCommand`. Build a command of your own with `makeBundleCommand`
from `@packall/host/cli`. The main entry point, `/plugin` and `/node` load nothing from
`@packall/host/cli`, so a program that only talks to a registry or runs through `@packall/host`
does not load the CLI.

## Parse npm specs

`NpmEcosystem` is npm's `Ecosystem` for `@packall/core`. An instance's `parseSpec` reads one spec,
such as `react@18.2.0`, `@babel/core@^7` or `typescript@next`. Check `_tag` on the returned
`SpecParse`. A `Parsed` value holds the `spec` and an `Invalid` value gives the `reason`.
To accept `npm:` prefixes too, pass `makeEcosystems(new NpmEcosystem())` to `@packall/core`'s
`parseSpec`, which returns an Effect `Result`.

## Read a package.json or a lockfile

`NpmEcosystem` also reads the files npm projects keep. `readInputFile(path, content, options)`
takes a file's content and returns a `Result` holding the specs it names. It tells a
`package.json` from a lockfile by content, so the path only names the file in an error.

```ts
import * as Result from "effect/Result";
import { NpmEcosystem } from "@packall/npm";

const content = JSON.stringify({ dependencies: { ms: "2.1.3" } });
const read = new NpmEcosystem().readInputFile("package.json", content, {});
if (Result.isSuccess(read)) {
	// read.success.specs holds one spec for each dependency.
}
```

For a lockfile, the result also carries `lockfile`, the pinned graph that `resolveLocked` and
`bundleLocked` in `@packall/core` take. The readers cover `package-lock.json` and
`npm-shrinkwrap.json` (v1 to v3), `pnpm-lock.yaml` (v5, v6, v9) and `bun.lock`. When
`pnpm-lock.yaml` also pins pnpm itself or `configDependencies`, the pinned graph leaves them out.

`parseInputFile` and `parseLockfile` are the same readers as plain functions that throw.
`detectLockfile` never throws. It returns a `LockfileDetection` to inspect: `Supported` with the
format, `Unsupported` for a yarn lockfile or a binary `bun.lockb`, or `NotALockfile`.

## Resolve the way npm does

`NpmEcosystem` answers the questions `@packall/core` asks while it walks a dependency graph. It
selects and orders versions by semver, reads a dependency's range, alias or protocol, and matches
a package's `os`, `cpu` and `libc` against the platforms a run targets. Its options say which
edges a run follows:

```ts
import { platformTargets } from "@packall/core";
import { NpmEcosystem } from "@packall/npm";

const npm = new NpmEcosystem({
	optional: true,
	peer: false,
	platforms: platformTargets([{ os: "linux", cpu: "x64" }]),
});
```

`optional`, `peer` and `dev` default to `true` and `platforms` to every platform. `dev` says whether
`readInputFile` and a lockfile run include a project's `devDependencies`. Platforms narrow only
along an optional dependency. A required dependency filtered by platform would leave a bundle that
installs nowhere.

The backend's manifests list each version's dependencies as `edges`, labelled `prod`, `optional`
or `peer` with the same kind as each edge's `metadata`, and carry `os`, `cpu` and `libc` as their own. A peer that `peerDependenciesMeta` marks
optional is not an edge. The rules are also exported as plain functions: `selectVersions`,
`compareVersions`, `parseDependencyTarget` and `isIncluded`.

## Configure a registry

The backend accepts parsed `.npmrc` configuration and a list of registry entries that go
ahead of it. It supports the same practical configuration shape as npm:

```ini
registry=https://artifactory.example/api/npm/npm-remote/
@acme:registry=https://artifactory.example/api/npm/acme/
//artifactory.example/api/npm/:_authToken=${NPM_TOKEN}
```

Use `parseNpmrc` when an application already has the file contents, or let the Node
entrypoint load project and user configuration in npm's precedence order. Credentials
support bearer tokens, pre-encoded basic auth, and `username`/`_password`; secrets stay
redacted until the authorization header is built.

`registries` names registries for one run. `parseRegistryEntry` reads an entry from text:

| Entry          | Asked for                                                              |
| -------------- | ---------------------------------------------------------------------- |
| `<url>`        | every package whose scope has no registry of its own                   |
| `@scope=<url>` | the packages of that scope, ahead of every other registry              |
| `*=<url>`      | every package no scope entry claims, in place of `.npmrc`'s registries |

`registryCandidates` returns the registries to ask for one package, in order. The engine asks
the first, and the rest only when its `registryFallback` option is on.

## TLS trust

`strict-ssl`, `cafile` and `ca`/`ca[]` are read from the same configuration. They are not
applied here: TLS belongs to whatever opens the socket, so `tlsConfigFor` reports what was
configured and the host applies it to its own HTTP client. `resolveTls`, in the `/node`
entrypoint, is the same thing with `cafile` read from disk.

```ts
import * as Effect from "effect/Effect";
import { parseNpmrc } from "@packall/npm";
import { resolveTls } from "@packall/npm/node";

const npmrc = parseNpmrc("cafile=/etc/ssl/certs/corp-root-ca.pem", {});

// Needs a FileSystem in context, since this is the variant that reads `cafile`.
const program = Effect.gen(function* () {
	const { settings, warnings } = yield* resolveTls(npmrc);
	// settings: { rejectUnauthorized: boolean, ca: ReadonlyArray<string> }
});
```

An unreadable `cafile` is reported in `warnings` rather than failing — the system store may
still be enough, and a certificate error that names no file is worse than a warning that
does.

## Backend behavior

The backend speaks the two npm registry endpoints needed by the engine: package metadata
and tarball downloads. It performs a bounded preflight check, applies request and
preflight timeouts, and caches packuments during a run. Retries use capped exponential
backoff with jitter, but only for transient network errors, HTTP 5xx responses, and HTTP 429. Authentication errors, missing packages, integrity failures, and other permanent
responses are not retried.

```ts
import { layer as npmRegistry } from "@packall/npm";

const registry = npmRegistry({
	registries: [{ _tag: "Default", url: "https://registry.example/" }],
	requestTimeoutMs: 10_000,
	rewriteTarballHost: false,
});
```

Hand it to the engine with `layerRegistries({ [NpmEcosystem.id]: registry })` from
`@packall/core`, which takes one backend for each ecosystem.

Set `rewriteTarballHost: true` when a proxy returns tarball URLs on a host or path that
should be replaced by the registry that answered for the package. The default uses the URL returned in the
packument.

See the [packall documentation](https://packall.vercel.app/docs) and the
[`@packall/npm` API reference](https://packall.vercel.app/docs/npm/versions/next/api)
for the complete API.

## License

MIT
