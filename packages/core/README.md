# @packall/core

The registry-agnostic engine behind packall. It resolves package specs, walks their
dependency closures, verifies downloads, and writes registry-shaped bundle artifacts.
The engine does not know how a registry speaks HTTP: that boundary is the `Registry`
service.

## Install

```bash
npm install @packall/core effect
```

`effect` is a peer dependency. The default entry point is browser-safe. Node-specific
archive support is available explicitly from `@packall/core/node`.

## Registry service

Implement or provide `Registry` when embedding the engine. A registry backend supplies
three operations:

- `preflight` checks that the registry is reachable.
- `packument(name)` reads package metadata and published versions.
- `download(manifest, dist)` returns the bytes of one file from `manifest.dists`.

The engine then handles resolution, lockfile pinning, platform filtering, integrity
verification, progress reporting, manifests, layouts, and archive planning.

## Ecosystems

The specs you pass in are parsed by an ecosystem, not by the engine. An ecosystem extends
`Ecosystem` with an `id` and a `parseSpec`, and `makeEcosystems` composes one or more of them into
a router. `parseSpec` and `parseSpecs` route each spec by its prefix, so `pinned:react@18.2.0`
goes to the ecosystem whose id is `pinned`, and a spec with no prefix goes to the default.

Each ecosystem also writes its own packages with `formatPackage`. `formatPackage(pkg, ecosystems)`
adds the ecosystem's prefix exactly when it is not the run's default, and the engine prints every
package that way. Pass the router to the engine as `ecosystems` in its options.

An ecosystem reads its own input files too. `readInputFile(path, ecosystems, options)` reads the
file and hands its content to the default ecosystem's `readInputFile`, which returns the specs and,
for a lockfile, the pinned graph that `resolveLocked` and `bundleLocked` take. No other ecosystem
is tried. `lockfiles` lists the lockfile names the ecosystem reads, in the order a directory
holding several is searched.

## Bundle from code

```ts
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import type { InputFileResult, PackageSpec } from "@packall/core";
import {
	bundle,
	defaultBundleOptions,
	Ecosystem,
	InvalidSpecError,
	makeEcosystems,
	parseSpec,
	Registry,
	UnrecognizedInputFileError,
} from "@packall/core";

// An ecosystem whose specs are always pinned: `name@x.y.z`. It reads no files.
class PinnedEcosystem extends Ecosystem {
	readonly id = "pinned";
	readonly lockfiles = [];

	parseSpec(text: string): Result.Result<PackageSpec, InvalidSpecError> {
		const at = text.lastIndexOf("@");
		const version = text.slice(at + 1);
		if (at <= 0 || !/^\d+\.\d+\.\d+$/.test(version)) {
			return Result.fail(new InvalidSpecError(text, "expected name@x.y.z"));
		}
		return Result.succeed({
			name: text.slice(0, at),
			selector: { _tag: "Exact", version },
			raw: text,
		});
	}

	formatPackage(name: string, version: string): string {
		return `${name}@${version}`;
	}

	readInputFile(filePath: string): Result.Result<InputFileResult, UnrecognizedInputFileError> {
		return Result.fail(new UnrecognizedInputFileError(filePath));
	}
}

const ecosystems = makeEcosystems(new PinnedEcosystem());

const program = Effect.gen(function* () {
	// The surrounding Effect runtime provides Registry, Progress, filesystem,
	// crypto, and the Node archive layer.
	yield* Registry;
	const spec = yield* Effect.fromResult(parseSpec("react@18.2.0", ecosystems));
	return yield* bundle([spec], {
		...defaultBundleOptions,
		ecosystems,
		outDir: "./bundles",
		toolVersion: "example",
	});
});
```

In practice, compose the program with an Effect layer that provides `Registry`,
`Progress`, and the archive backend. The public API also exposes `plan`, `resolve`,
`resolveLocked`, `bundleLocked`, `readInputFile`, `readSpecFile`, and manifest helpers for
applications that need more control than `bundle` provides.

See the [packall documentation](https://packall.vercel.app/docs) and the
[`@packall/core` API reference](https://packall.vercel.app/docs/api/core) for the full
typed surface.

## License

MIT
