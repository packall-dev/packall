# @packall/core

The registry-agnostic engine behind packall. It resolves package specs, walks their
dependency closures, verifies downloads, and writes registry-shaped bundle artifacts.
The engine does not know how a registry speaks HTTP: that boundary is the `Registries`
service, which holds one `Registry` backend for each ecosystem.

## Install

```bash
npm install @packall/core effect
```

`effect` is a peer dependency. The default entry point is browser-safe. Node-specific
archive support is available explicitly from `@packall/core/node`.

## Registry service

Implement or provide a `Registry` for each ecosystem when embedding the engine, and hand the
backends over together with `layerRegistries({ [ecosystem.id]: backendLayer })`. The engine
fetches each package from its own ecosystem's backend. A registry backend supplies five required
operations and can optionally report sizes.

- `preflight` checks that the registry is reachable.
- `candidates(name)` lists the registries to ask for a package, in order. A backend with one
  registry returns it alone.
- `packument(name, registry)` reads package metadata and published versions from one of them.
- `metadata(manifest, dist, registry)` reports the version's dependencies, reading them from
  the specified file when the registry publishes them per file.
- `download(manifest, dist, registry)` returns the bytes of one file from `manifest.dists`, from
  the registry whose `packument` returned the manifest.
- `size(manifest, dist, registry)`, which is optional, says how large a file is without
  downloading it. The engine asks only for a platform-specific file whose packument gives no
  `size`, and only when the size threshold needs that.

The engine asks the first candidate. With `registryFallback` on, it asks the next when one fails
with `PackageNotFoundError`, and no other failure moves on.

The engine then handles the dependency walk, lockfile pinning, integrity verification,
progress reporting, manifests, layouts, and archive planning. A manifest lists the version's
`edges` and carries its ecosystem's `metadata`, which the engine never reads.

## Ecosystems

The specs you pass in are parsed by an ecosystem, not by the engine. An ecosystem extends
`Ecosystem` with an `id` and a `parseSpec`, and `makeEcosystems` composes one or more of them into
a router. `parseSpec` and `parseSpecs` route each spec by its prefix, so `pinned:react@18.2.0`
goes to the ecosystem whose id is `pinned`, and a spec with no prefix goes to the default.

Implement `Ecosystem.parseSpec` with plain objects. Return `{ _tag: "Parsed", spec }` for a
valid spec or `{ _tag: "Invalid", reason }` for an error. Core's `parseSpec(raw, ecosystems)`
returns an Effect `Result` and keeps the entire input, prefix included, in `spec.raw` or
`InvalidSpecError.spec`. The adapter's `readInputFile` and `selectVersions` also return `Result`.

Each ecosystem also writes its own packages with `formatPackage`, and its specs with
`formatSpec`. `formatPackage(pkg, ecosystems)` adds the ecosystem's prefix exactly when it is not
the run's default, and the engine prints every package that way. `formatSpec(spec, ecosystems)`
prefixes a spec the same way. Pass the router to the engine as `ecosystems` in its options.

An ecosystem reads its own input files too. `readInputFile(path, ecosystems, options)` reads the
file and hands its content to the default ecosystem's `readInputFile`, which returns the specs and,
for a lockfile, the pinned graph that `resolveLocked` and `bundleLocked` take. No other ecosystem
is tried. `lockfiles` lists recognized lockfile names. If detection finds several candidates,
the command needs a choice.

The engine walks the graph and asks the ecosystem at each node. Every package and edge goes back
to the ecosystem its package names:

| Method                                           | Answers                                                                                             |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `selectVersions(packument, selector, selection)` | which published versions a selector names, best first                                               |
| `compareVersions(a, b)`                          | how two versions order, which also orders the output                                                |
| `followsEdge(edge, features, environment)`       | whether the run follows an edge at all                                                              |
| `requiresEdge(edge, features, environment)`      | whether a followed edge that cannot be resolved stops it                                            |
| `edgeTarget(edge)`                               | the package and selector an edge's requirement names                                                |
| `includes(edge, manifest)`                       | whether the package an edge led to is kept for the targets                                          |
| `platformsOf(manifest)`                          | the platforms a version is published for                                                            |
| `filePlatforms(manifest, dist)`                  | the platforms one file is built for, which the size threshold counts it under                       |
| `sizeBound(dist)`                                | the most bytes a file can be when its packument gives no size                                       |
| `narrowsAlong(edge)`                             | whether narrowing leaves out the package an edge leads to when it is built only for other platforms |
| `staysOffPlatform(manifest, dist)`               | whether a platform-specific file stays wherever its package does                                    |
| `settleEnvironments(closures)`                   | which environments a root's closure leaves out, and why                                             |
| `manifestOptions(environments)`                  | its keys in the options block of `bundle-manifest.json`                                             |

An ecosystem's own options, such as which edges it follows and which platforms it keeps, belong
to its instance. The engine's options hold none of them.

## Bundle from code

```ts
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import type {
	Edge,
	EdgeTarget,
	InputFileResult,
	PackageDist,
	PackageManifest,
	Packument,
	Selector,
	SpecParse,
} from "@packall/core";
import {
	bundle,
	defaultBundleOptions,
	Ecosystem,
	formatSelector,
	makeEcosystems,
	NoMatchingVersionsError,
	parseSpec,
	UnrecognizedInputFileError,
	VersionNotFoundError,
} from "@packall/core";

// An ecosystem whose specs and edges are always pinned: `name@x.y.z`. It reads
// no files, follows every edge and keeps every package.
class PinnedEcosystem extends Ecosystem {
	readonly id = "pinned";
	readonly lockfiles = [];

	parseSpec(text: string): SpecParse {
		const at = text.lastIndexOf("@");
		const version = text.slice(at + 1);
		if (at <= 0 || !/^\d+\.\d+\.\d+$/.test(version)) {
			return { _tag: "Invalid", reason: "expected name@x.y.z" };
		}
		return {
			_tag: "Parsed",
			spec: { name: text.slice(0, at), selector: { _tag: "Exact", version }, raw: text },
		};
	}

	formatPackage(name: string, version: string): string {
		return `${name}@${version}`;
	}

	formatSpec(name: string, selector: Selector): string {
		return `${name}@${formatSelector(selector)}`;
	}

	readInputFile(filePath: string): Result.Result<InputFileResult, UnrecognizedInputFileError> {
		return Result.fail(new UnrecognizedInputFileError(filePath));
	}

	selectVersions(
		packument: Packument,
		selector: Selector,
	): Result.Result<ReadonlyArray<string>, VersionNotFoundError | NoMatchingVersionsError> {
		const published = Object.keys(packument.versions);
		// Only a pin selects here, so a range or a tag matches nothing.
		if (selector._tag !== "Exact") {
			return Result.fail(
				new NoMatchingVersionsError(packument.name, formatSelector(selector), published),
			);
		}
		return published.includes(selector.version)
			? Result.succeed([selector.version])
			: Result.fail(new VersionNotFoundError(packument.name, selector.version, published));
	}

	compareVersions(a: string, b: string): number {
		return a.localeCompare(b, undefined, { numeric: true });
	}

	metadataFiles(manifest: PackageManifest): ReadonlyArray<PackageDist> {
		return manifest.dists;
	}

	followsEdge(): boolean {
		return true;
	}

	edgeTarget(edge: Edge): EdgeTarget {
		return {
			_tag: "Registry",
			name: edge.name,
			selector: { _tag: "Exact", version: edge.requirement },
		};
	}

	includes(): boolean {
		return true;
	}

	platformsOf(): ReadonlyArray<string> {
		return [];
	}

	treePath(name: string, dist: PackageDist): string {
		return `pkg-${encodeURIComponent(name)}/${dist.filename}`;
	}

	flatFileName(_name: string, _version: string, dist: PackageDist): string {
		return dist.filename;
	}

	fileSafeName(name: string, version: string): string {
		return this.formatPackage(encodeURIComponent(name), version);
	}

	importGuide() {
		return { contents: "Pinned packages", instructions: "Copy the files into your registry." };
	}

	manifestEntry(): Readonly<Record<string, unknown>> {
		return {};
	}

	manifestOptions(): Readonly<Record<string, unknown>> {
		return {};
	}
}

const ecosystems = makeEcosystems(new PinnedEcosystem());

const program = Effect.gen(function* () {
	const spec = yield* Effect.fromResult(parseSpec("react@18.2.0", ecosystems));
	return yield* bundle([spec], {
		...defaultBundleOptions,
		ecosystems,
		outDir: "./bundles",
		toolVersion: "example",
	});
});
```

In practice, compose the program with an Effect layer that provides `Registries`, built
with `layerRegistries`, `Progress`, the archive backend, `FileSystem` and `Path`, and a `Digest`,
such as `NodeCrypto.layerDigest` from `@effect/platform-node`. The public API also exposes `plan`, `resolve`,
`resolveLocked`, `bundleLocked`, `readInputFile`, `readSpecFile`, and manifest helpers for
applications that need more control than `bundle` provides.

`plan` and `planLocked` add up the resolution's platform-specific files as `platformFiles`,
measured against `platformThreshold` in megabytes. Over the default of 250, they only report the
measurement. An explicit positive threshold makes both operations fail with
`PlatformThresholdError` if known sizes alone exceed it. `0` skips measurement.

See the [packall documentation](https://packall.vercel.app/docs) and the
[`@packall/core` API reference](https://packall.vercel.app/docs/core/versions/next/api) for the full
typed surface.

## License

MIT
