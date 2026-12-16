/**
 * End-to-end bundling, against a real file system and a fake registry.
 *
 * These tests are the ones that would have caught the original tool's worst
 * behaviours: leaving debris in the working directory, hanging on a dead
 * network, and producing a bundle whose contents nobody can audit.
 */
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

import { NodeCrypto, NodeServices } from "@effect/platform-node";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	bundle,
	bundleLocked,
	bundleResolved,
	outputEntries,
	plan,
	planLocked,
	prepareResolved,
	summarize,
} from "../src/bundle.js";
import type { BundleContext, BundleResult } from "../src/bundle.js";
import { makeEcosystems, parseSpec as parseRouted } from "../src/ecosystem/ecosystems.js";
import { Layout } from "../src/enums/layout.js";
import { IntegrityError, OutputError } from "../src/errors.js";
import { prepareFileBundle } from "../src/file-bundle.js";
import type { BundleManifest } from "../src/manifest.js";
import { buildManifest, serializeManifest } from "../src/manifest.js";
import { layerArchiver } from "../src/node/index.js";
import { defaultBundleOptions, type BundleOptions } from "../src/options.js";
import * as Progress from "../src/progress.js";
import { layerRegistries, Registry, type Registries, type PackageDist } from "../src/registry.js";
import type { Resolution } from "../src/resolve.js";
import { defined } from "./defined.js";
import { FakeEcosystem, fakeEcosystems, fakeEcosystemsWith, parseSpec } from "./fake-ecosystem.js";
import {
	layerFakeRegistry,
	layerServing,
	makeFakeRegistry,
	type Catalog,
	type FakeRegistryOptions,
} from "./fake-registry.js";
import { lockedTree } from "./locked-tree.js";
import { readTar } from "./read-tar.js";

let workDir: string;
let stagingRoot: string;
let tempRequests: number;

beforeEach(() => {
	workDir = mkdtempSync(join(tmpdir(), "packall-test-"));
	stagingRoot = join(workDir, "staging");
	tempRequests = 0;
	mkdirSync(stagingRoot);
});

afterEach(() => {
	rmSync(workDir, { recursive: true, force: true });
});

const catalog: Catalog = {
	app: {
		"1.0.0": { dependencies: { lib: "^1.0.0" } },
		"2.0.0": { dependencies: { lib: "^1.0.0" } },
	},
	lib: { "1.0.0": { dependencies: { util: "1.0.0" } } },
	util: { "1.0.0": {} },
	other: { "1.0.0": { dependencies: { util: "1.0.0" } } },
};

/**
 * The Node file system, with temp directories made under this test's own
 * `stagingRoot` rather than the shared system temp directory, where other
 * suites running in parallel create and remove entries of their own.
 */
const layerFileSystem = Layer.effect(
	FileSystem.FileSystem,
	Effect.map(FileSystem.FileSystem, (fs) =>
		FileSystem.FileSystem.of({
			...fs,
			makeTempDirectory: (options) =>
				fs.makeTempDirectory({ ...options, directory: stagingRoot }),
			makeTempDirectoryScoped: (options) => {
				tempRequests += 1;
				return fs.makeTempDirectoryScoped({ ...options, directory: stagingRoot });
			},
		}),
	),
).pipe(Layer.provide(NodeServices.layer));

const bundleStorage = (
	registries: Layer.Layer<Registries>,
	progress: Layer.Layer<Progress.Progress> = Progress.layerSilent,
) =>
	Layer.mergeAll(
		registries,
		progress,
		layerArchiver,
		NodeServices.layer,
		NodeCrypto.layerDigest,
		layerFileSystem,
	);

const bundleWithRegistries = (
	specs: ReadonlyArray<string>,
	overrides: Partial<BundleOptions>,
	registries: Layer.Layer<Registries>,
	progress: Layer.Layer<Progress.Progress> = Progress.layerSilent,
): Effect.Effect<BundleResult, unknown, never> => {
	const options: BundleContext = {
		...defaultBundleOptions,
		ecosystems: fakeEcosystems,
		outDir: join(workDir, "out"),
		concurrency: 4,
		toolVersion: "test",
		...overrides,
	};
	// No cast on the way out: if a service is missing, that has to be a compile
	// error here rather than a failure at run time.
	const parsed = specs.map((raw) => Result.getOrThrow(parseRouted(raw, options.ecosystems)));
	return bundle(parsed, options).pipe(Effect.provide(bundleStorage(registries, progress)));
};

const writeResolved = (api: string, resolution: Resolution, context: BundleContext) =>
	api === "direct"
		? Effect.asVoid(bundleResolved(resolution, context))
		: Effect.asVoid(prepareResolved(resolution, context).write);

const bundleEffect = (
	specs: ReadonlyArray<string>,
	overrides: Partial<BundleOptions> = {},
	registryOptions: FakeRegistryOptions = {},
	registryCatalog: Catalog = catalog,
	progress?: Layer.Layer<Progress.Progress>,
) =>
	bundleWithRegistries(
		specs,
		overrides,
		layerFakeRegistry(registryCatalog, registryOptions),
		progress,
	);

const runBundle = (
	specs: ReadonlyArray<string>,
	overrides: Partial<BundleOptions> = {},
	registryOptions: FakeRegistryOptions = {},
	registryCatalog: Catalog = catalog,
): Promise<BundleResult> =>
	Effect.runPromise(bundleEffect(specs, overrides, registryOptions, registryCatalog));

/** Staging directories this test's runs have left behind. */
const stagingEntries = (): ReadonlyArray<string> => readdirSync(stagingRoot);

/** Entry names inside a tarball. */
const entriesOf = async (tarballPath: string): Promise<Array<string>> =>
	(await readTar(tarballPath)).map((entry) => entry.path).toSorted();

const archiveManifest = async (path: string): Promise<BundleManifest> => {
	const entry = (await readTar(path)).find((file) => file.path === "bundle-manifest.json");
	return JSON.parse(new TextDecoder().decode(defined(entry).bytes));
};

const packedTarballs = async (archive: string) =>
	(await readTar(archive))
		.flatMap(({ type, path, bytes }) => (path.endsWith(".tgz") ? [{ type, path, bytes }] : []))
		.toSorted((a, b) => a.path.localeCompare(b.path));

const servingApp = (content: string) =>
	Layer.succeed(Registry)(makeFakeRegistry({ app: { "1.0.0": { content } } }).service);

/* -------------------------------------------------------------------------- */

describe("bundle — per-spec layout (the default)", () => {
	it("writes one tarball per requested spec", async () => {
		const result = await runBundle(["app@1.0.0"]);
		expect(result.artifacts).toHaveLength(1);
		expect(defined(result.artifacts[0]).path).toContain("app@1.0.0.tgz");
	});

	it("puts the whole closure in the ecosystem's registry layout", async () => {
		const result = await runBundle(["app@1.0.0"]);
		const entries = await entriesOf(defined(result.artifacts[0]).path);
		expect(entries).toContain("app/app-1.0.0.tgz");
		expect(entries).toContain("lib/lib-1.0.0.tgz");
		expect(entries).toContain("util/util-1.0.0.tgz");
		expect(entries).toContain("bundle-manifest.json");
		expect(entries).toContain("IMPORT.md");
	});

	it("writes one tarball per version under --all-versions", async () => {
		const result = await runBundle(["app@*"], { allVersions: true });
		const names = result.artifacts
			.map((artifact) => artifact.path.split(/[/\\]/).pop())
			.toSorted();
		expect(names).toEqual(["app@1.0.0.tgz", "app@2.0.0.tgz"]);
	});

	it("records only the environments that selected each per-spec version and registration", async () => {
		const environments = ["future", "current", "legacy"];
		const ecosystems = makeEcosystems(new FakeEcosystem("fake", { environments }), [
			new FakeEcosystem("shelved", { environments }),
		]);
		const result = await runBundle(
			[
				"app@*",
				"app@1.0.0 if current",
				"app@1.0.0 if legacy",
				"shelved:app@1.0.0 if future",
				"other@1.0.0 if future",
			],
			{ ecosystems },
			{},
			{
				app: { "1.0.0": {}, "2.0.0": { environments: ["future", "current"] } },
				other: { "1.0.0": { dependencies: { app: "1.0.0" } } },
			},
		);

		expect(result.resolution.roots[0]?.environments).toEqual(environments);
		expect(result.artifacts.map(({ spec }) => spec)).toEqual([
			"app@*",
			"app@*",
			"shelved:app@1.0.0 if future",
			"other@1.0.0 if future",
		]);
		const archives = [
			["app@1.0.0.tgz", "fakeEnvironments", ["current", "legacy"]],
			["app@2.0.0.tgz", "fakeEnvironments", ["future", "current"]],
			["shelved+app@1.0.0.tgz", "shelvedEnvironments", ["future"]],
		] as const;
		await Promise.all(
			archives.map(async ([file, key, expected]) => {
				const manifest = await archiveManifest(join(workDir, "out", file));
				expect.soft(manifest.roots[0]?.environments).toEqual(expected);
				expect.soft(manifest.options[key]).toEqual(expected);
			}),
		);
	});

	// A root is a *spec*, and several specs can name one package: `app`,
	// `app@latest` and `app@1.0.0` are three ways of asking for the same thing,
	// and after resolution they are indistinguishable. Each used to get its own
	// archive — the same bytes, under the same file name, written over each
	// other — so the run reported three artifacts for one file on disk, and the
	// duplication ratio that decides whether to ask about the layout counted
	// them, which had the tool offering to deduplicate its own duplication.
	it("writes one tarball when several specs resolve to the same version", async () => {
		const result = await runBundle(["app@1.0.0", "app@^1.0.0", "app@~1.0.0"]);
		expect(result.artifacts).toHaveLength(1);
		expect(defined(result.artifacts[0]).path).toContain("app@1.0.0.tgz");
	});

	it("still writes one tarball each when they resolve to different versions", async () => {
		const result = await runBundle(["app@1.0.0", "app@2.0.0"]);
		const names = result.artifacts
			.map((artifact) => artifact.path.split(/[/\\]/).pop())
			.toSorted();
		expect(names).toEqual(["app@1.0.0.tgz", "app@2.0.0.tgz"]);
	});

	it("counts the deduplicated archives in the plan summary", async () => {
		// What `chooseLayout` reads. Counting both roots here reported 2×
		// duplication for a bundle holding one copy of everything.
		const resolution = await Effect.runPromise(
			plan([parseSpec("app@1.0.0"), parseSpec("app@^1.0.0")], {
				...defaultBundleOptions,
				ecosystems: fakeEcosystems,
				outDir: join(workDir, "out"),
			}).pipe(Effect.provide(Layer.merge(layerFakeRegistry(catalog), Progress.layerSilent))),
		);

		const summary = summarize(resolution);
		expect(summary.perSpecArchives).toBe(1);
		expect(summary.perSpecEntries).toBe(summary.uniquePackages);
	});

	// Shared dependencies repeat across archives, but must only be fetched once.
	it("downloads a shared dependency exactly once across archives", async () => {
		const result = await runBundle(["app@1.0.0", "other@1.0.0"]);
		expect(result.artifacts).toHaveLength(2);
		const utilCount = result.resolution.packages.filter((pkg) => pkg.name === "util").length;
		expect(utilCount).toBe(1);
		const contents = await Promise.all(
			result.artifacts.map((artifact) => entriesOf(artifact.path)),
		);
		for (const entries of contents) {
			expect(entries).toContain("util/util-1.0.0.tgz");
		}
	});

	// Only the second registry holds these bytes. Asked of the first, the
	// download would fail its checksum.
	it("downloads a package from the registry that answered for it", async () => {
		const result = await runBundle(
			["private@1.0.0"],
			{ registryFallback: true },
			{
				mirrors: {
					"https://second.test/": { private: { "1.0.0": { content: "second's" } } },
				},
			},
		);
		expect(result.artifacts).toHaveLength(1);
	});
});

describe("bundle — specs beside a lockfile", () => {
	// `lib@^1.0.0` is 1.1.0 on the registry, and the lockfile pins it at 1.0.0.
	const published: Catalog = {
		app: { "1.0.0": { dependencies: { lib: "^1.0.0" } } },
		lib: { "1.0.0": {}, "1.1.0": {} },
	};

	const pinned = lockedTree({
		roots: [{ prod: "app@1.0.0", specifier: "^1.0.0" }],
		packages: { "app@1.0.0": ["lib@1.0.0"], "lib@1.0.0": [] },
	});

	it("writes one archive for a spec at the locked version, and downloads it once", async () => {
		const { service, log } = makeFakeRegistry(published);
		const result = await Effect.runPromise(
			bundleLocked(pinned, {
				...defaultBundleOptions,
				ecosystems: fakeEcosystems,
				outDir: join(workDir, "out"),
				toolVersion: "test",
				specs: [parseSpec("app@1.0.0")],
			}).pipe(
				Effect.provide(
					Layer.mergeAll(
						layerServing(service),
						Progress.layerSilent,
						layerArchiver,
						NodeServices.layer,
						NodeCrypto.layerDigest,
						layerFileSystem,
					),
				),
			),
		);

		expect.soft(result.artifacts).toHaveLength(1);
		expect.soft(log.downloads.toSorted()).toEqual(["app@1.0.0", "lib@1.0.0", "lib@1.1.0"]);
		// The archive serves both roots, so it holds what each of them needs.
		expect
			.soft(await entriesOf(defined(result.artifacts[0]).path))
			.toEqual(
				expect.arrayContaining([
					"app/app-1.0.0.tgz",
					"lib/lib-1.0.0.tgz",
					"lib/lib-1.1.0.tgz",
				]),
			);
	});
});

// A scoped package is a top-level entry beginning with `@`, and in a tar file
// list a leading `@` means "splice in the entries of that archive". Nothing in
// the suite packed a scoped package, so the bundler shipped unable to bundle
// most of the registry — including every native binding, which is exactly what
// somebody is bundling when they reach for this tool.
describe("bundle — scoped packages", () => {
	const scopedCatalog: Catalog = {
		"@scope/thing": { "1.0.0": { dependencies: { util: "1.0.0" } } },
		// An unscoped package whose name is what `@scope` becomes once the `@` is
		// stripped. Its presence is the difference between the two failure modes.
		scope: { "1.0.0": {} },
		util: { "1.0.0": {} },
	};

	// Previously: ENOENT for `scope`, a path that exists nowhere in the tree.
	it("packs a scoped root into a per-spec archive", async () => {
		const result = await runBundle(["@scope/thing@1.0.0"], {}, {}, scopedCatalog);
		const entries = await entriesOf(defined(result.artifacts[0]).path);
		expect(entries).toContain("@scope/thing/thing-1.0.0.tgz");
		expect(entries).toContain("util/util-1.0.0.tgz");
	});

	// Previously: no error at all. `@scope` was stripped to `scope`, the unscoped
	// package absorbed it, and the scoped tarball was silently absent from an
	// archive that reported success.
	it("keeps a scoped package when an unscoped one could absorb its name", async () => {
		const result = await runBundle(
			["@scope/thing@1.0.0", "scope@1.0.0"],
			{ layout: "single" },
			{},
			scopedCatalog,
		);
		const entries = await entriesOf(defined(result.artifacts[0]).path);
		expect(entries).toContain("@scope/thing/thing-1.0.0.tgz");
		expect(entries).toContain("scope/scope-1.0.0.tgz");
	});

	// A scope survives into the archive's *file name*, and this is why. Flattened
	// to `something-somewhat`, a scoped package and an unscoped one wanted the
	// same file: two different packages, one path, the second landing on the
	// first, and a run reporting two artifacts for whichever survived. A bundle
	// short a package, reported as complete, is the failure this tool exists to
	// prevent — so an unscoped name, which may never begin with `@`, can no
	// longer be spelled by a scoped one.
	describe("a scoped root beside the unscoped name flattening would produce", () => {
		const lookalikeCatalog: Catalog = {
			"@something/somewhat": { "1.0.0": {} },
			"something-somewhat": { "1.0.0": {} },
		};

		it("writes both, under names that keep them apart", async () => {
			const result = await runBundle(
				["@something/somewhat@1.0.0", "something-somewhat@1.0.0"],
				{},
				{},
				lookalikeCatalog,
			);

			const names = result.artifacts
				.map((artifact) => artifact.path.split(/[/\\]/).pop())
				.toSorted();

			expect(names).toEqual([
				"@something-somewhat@1.0.0.tgz",
				"something-somewhat@1.0.0.tgz",
			]);
		});

		// Reported and on disk have to agree. They did not before: two artifacts
		// were reported for one file, which is the shape of the bug.
		it("puts as many files on disk as it reports", async () => {
			const result = await runBundle(
				["@something/somewhat@1.0.0", "something-somewhat@1.0.0"],
				{},
				{},
				lookalikeCatalog,
			);

			expect(readdirSync(join(workDir, "out")).toSorted()).toEqual(
				result.artifacts.map((artifact) => artifact.path.split(/[/\\]/).pop()).toSorted(),
			);
		});

		it("packs the scoped one's own tarball, not the unscoped one's", async () => {
			const result = await runBundle(["@something/somewhat@1.0.0"], {}, {}, lookalikeCatalog);

			const entries = await entriesOf(defined(result.artifacts[0]).path);
			expect(entries).toContain("@something/somewhat/somewhat-1.0.0.tgz");
			expect(entries).not.toContain("something-somewhat/something-somewhat-1.0.0.tgz");
		});
	});

	// Keeping the `@` rules out the collision that matters, not every collision:
	// `@a/b-c` and `@a-b/c` both flatten to `@a-b-c`. Pathological rather than
	// plausible — but silent if unguarded, which is the part that is not allowed.
	describe("when two packages still want one archive name", () => {
		const collidingCatalog: Catalog = {
			"@a/b-c": { "1.0.0": {} },
			"@a-b/c": { "1.0.0": {} },
		};

		it("refuses, and names both", async () => {
			const failure = await Effect.runPromise(
				bundleEffect(["@a/b-c@1.0.0", "@a-b/c@1.0.0"], {}, {}, collidingCatalog).pipe(
					Effect.flip,
				),
			);

			expect(failure).toBeInstanceOf(OutputError);
			const message = String(failure);
			expect(message).toContain("@a/b-c@1.0.0");
			expect(message).toContain("@a-b/c@1.0.0");
			expect(message).toContain("@a-b-c@1.0.0.tgz");
			expect(message).toContain(
				"@a-b-c@1.0.0.tgz. Use --layout single, or bundle them into separate --out directories.",
			);
		});

		// `--force` is permission to replace what was already in the directory,
		// not to let one run overwrite itself.
		it("refuses under --force too", async () => {
			const failure = await Effect.runPromise(
				bundleEffect(
					["@a/b-c@1.0.0", "@a-b/c@1.0.0"],
					{ force: true },
					{},
					collidingCatalog,
				).pipe(Effect.flip),
			);

			expect(failure).toBeInstanceOf(OutputError);
		});

		// Nothing is fetched before the refusal: the check runs on the plan.
		it("refuses before anything is downloaded", async () => {
			await Effect.runPromise(
				bundleEffect(["@a/b-c@1.0.0", "@a-b/c@1.0.0"], {}, {}, collidingCatalog).pipe(
					Effect.flip,
				),
			);

			expect(readdirSync(workDir)).not.toContain("out");
		});

		// The layout the error recommends has to actually work, or the advice is
		// worse than none: `single` stores packages at their real paths, scope
		// intact, so there is nothing to collide.
		it("packs both under the layout it recommends", async () => {
			const result = await runBundle(
				["@a/b-c@1.0.0", "@a-b/c@1.0.0"],
				{ layout: "single" },
				{},
				collidingCatalog,
			);

			const entries = await entriesOf(defined(result.artifacts[0]).path);
			expect(entries).toContain("@a/b-c/b-c-1.0.0.tgz");
			expect(entries).toContain("@a-b/c/c-1.0.0.tgz");
		});
	});

	it("records entry names without a ./ prefix", async () => {
		const result = await runBundle(["@scope/thing@1.0.0"], {}, {}, scopedCatalog);
		const entries = await entriesOf(defined(result.artifacts[0]).path);
		expect(entries.every((entry) => !entry.startsWith("./"))).toBe(true);
	});
});

describe("bundle — single layout", () => {
	it("writes one deduplicated tarball", async () => {
		const result = await runBundle(["app@1.0.0", "other@1.0.0"], { layout: "single" });
		expect(result.artifacts).toHaveLength(1);
		expect(defined(result.artifacts[0]).path).toContain("bundle.tgz");

		const entries = await entriesOf(defined(result.artifacts[0]).path);
		expect(entries.filter((e) => e.endsWith(".tgz"))).toHaveLength(4);
		expect(entries).toContain("util/util-1.0.0.tgz");
	});

	it("honours --archive-name", async () => {
		const result = await runBundle(["app@1.0.0"], { layout: "single", archiveName: "q3-deps" });
		expect(defined(result.artifacts[0]).path).toContain("q3-deps.tgz");
	});
});

describe("bundle — dir layout", () => {
	it("writes an unpacked tree", async () => {
		const result = await runBundle(["app@1.0.0"], { layout: "dir" });
		expect(defined(result.artifacts[0]).kind).toBe("directory");
		const top = readdirSync(join(workDir, "out")).toSorted();
		expect(top).toContain("app");
		expect(top).toContain("bundle-manifest.json");
		expect(readdirSync(join(workDir, "out", "app"))).toEqual(["app-1.0.0.tgz"]);
	});
});

/**
 * One directory, every tarball in it, nothing nested — for tooling that
 * globs `*.tgz` rather than walking a registry tree.
 */
describe("bundle — flat layout", () => {
	it("keeps only planned metadata when given a per-spec skip list", async () => {
		const options: BundleContext = {
			...defaultBundleOptions,
			ecosystems: fakeEcosystems,
			layout: "flat",
			outDir: join(workDir, "out"),
			toolVersion: "test",
			concurrency: 4,
			skipExisting: new Set(["app@1.0.0.tgz", "IMPORT.md"]),
		};
		const result = await runBundle(["app@1.0.0"], options);
		const written = readdirSync(options.outDir).toSorted();

		expect.soft(written).toContain("app@1.0.0.tgz");
		expect.soft(written).not.toContain("IMPORT.md");
		expect.soft(outputEntries(result.resolution, options)).toEqual(written);
		expect
			.soft(result.artifacts.map((artifact) => artifact.path).toSorted())
			.toEqual(written.map((file) => join(options.outDir, file)));
	});

	it("writes every tarball into one directory", async () => {
		await runBundle(["app@1.0.0"], { layout: "flat" });

		expect(readdirSync(join(workDir, "out")).toSorted()).toEqual([
			"IMPORT.md",
			"app@1.0.0.tgz",
			"bundle-manifest.json",
			"lib@1.0.0.tgz",
			"util@1.0.0.tgz",
		]);
	});

	/**
	 * `dir` reports its tree as one artifact because the paths are what make it
	 * importable. Flat has no paths to preserve and every file publishes on its
	 * own, so one artifact per tarball is what the directory actually holds —
	 * reporting "1 artifact" over 56 files contradicted the run's own output.
	 */
	it("reports one artifact per file, not one for the directory", async () => {
		const result = await runBundle(["app@1.0.0"], { layout: "flat" });

		// Three tarballs, plus the manifest and the import guide — every loose
		// file the run wrote, so the count matches what `ls` shows.
		expect(
			result.artifacts.map((artifact) => artifact.path.split(/[/\\]/).pop()).toSorted(),
		).toEqual([
			"IMPORT.md",
			"app@1.0.0.tgz",
			"bundle-manifest.json",
			"lib@1.0.0.tgz",
			"util@1.0.0.tgz",
		]);
	});

	it("counts a package against its tarball, and none against the summary files", async () => {
		const result = await runBundle(["app@1.0.0"], { layout: "flat" });
		const byKind = (kind: string) => result.artifacts.filter((a) => a.kind === kind);

		expect(byKind("archive").every((artifact) => artifact.packageCount === 1)).toBe(true);
		expect(byKind("file").map((artifact) => artifact.packageCount)).toEqual([0, 0]);
		expect(byKind("directory")).toHaveLength(0);
	});

	// Every artifact names a file that is actually there, and carries its size.
	it("reports paths that exist, with their own byte counts", async () => {
		const result = await runBundle(["app@1.0.0"], { layout: "flat" });

		for (const artifact of result.artifacts) {
			expect(existsSync(artifact.path)).toBe(true);
			expect(artifact.bytes).toBeGreaterThan(0);
		}
	});

	it("records the flat path in the manifest, so it points at a file that exists", async () => {
		await runBundle(["app@1.0.0"], { layout: "flat" });

		const manifest = JSON.parse(
			readFileSync(join(workDir, "out", "bundle-manifest.json"), "utf8"),
		) as Record<string, any>;

		const util = manifest.packages.find((p: any) => p.name === "util");
		expect(util.files[0].path).toBe("util@1.0.0.tgz");
		expect(readdirSync(join(workDir, "out"))).toContain(util.files[0].path);
	});

	/**
	 * Flattening to the registry file name would drop the scope, so
	 * `@types/node` and `node` would both be `node-20.0.0.tgz` — two packages,
	 * one file, the second landing on the first. A bundle short a package and
	 * reported as complete is the one failure this tool exists to prevent, so
	 * the scope is kept.
	 */
	it("keeps a scoped package and the unscoped one that shares its bare name", async () => {
		const lookalikeCatalog: Catalog = {
			"@types/node": { "20.0.0": {} },
			node: { "20.0.0": {} },
		};

		await runBundle(
			["@types/node@20.0.0", "node@20.0.0"],
			{ layout: "flat" },
			{},
			lookalikeCatalog,
		);

		const written = readdirSync(join(workDir, "out")).toSorted();
		expect(written).toContain("@types-node@20.0.0.tgz");
		expect(written).toContain("node@20.0.0.tgz");
		expect(written).not.toContain("node-20.0.0.tgz");
	});

	// Keeping the scope rules out the collision that matters, not every
	// collision: `@a/b-c` and `@a-b/c` both flatten to `@a-b-c`. Silent if
	// unguarded, which is the part that is not allowed — and unlike per-spec,
	// here it is two *packages* rather than two archives.
	it("refuses when two packages still want one file name, and names both", async () => {
		const collidingCatalog: Catalog = {
			"@a/b-c": { "1.0.0": {} },
			"@a-b/c": { "1.0.0": {} },
		};

		const failure = await Effect.runPromise(
			bundleEffect(
				["@a/b-c@1.0.0", "@a-b/c@1.0.0"],
				{ layout: "flat" },
				{},
				collidingCatalog,
			).pipe(Effect.flip),
		);

		expect(failure).toBeInstanceOf(OutputError);
		const message = String(failure);
		expect(message).toContain("@a/b-c@1.0.0");
		expect(message).toContain("@a-b/c@1.0.0");
		expect(message).toContain("@a-b-c@1.0.0.tgz");
		expect(message).toContain(
			"only the file name to tell them apart. Use --layout dir to preserve registry paths.",
		);
	});

	it("writes an import guide for the flat layout", async () => {
		await runBundle(["app@1.0.0"], { layout: "flat" });
		const guide = readFileSync(join(workDir, "out", "IMPORT.md"), "utf8");

		expect(guide).toContain("laid out as flat");
	});
});

describe("bundle — two ecosystems", () => {
	const ecosystems = makeEcosystems(new FakeEcosystem("fake"), [new FakeEcosystem("shelved")]);
	const specs = ["app@1.0.0", "shelved:app@1.0.0"];
	const names = ["app", "lib", "util"];

	it.each([Layout.Dir, Layout.PerSpec])(
		"rejects invalid manifest options before staging any %s output",
		async (layout) => {
			const first = Object.assign(new FakeEcosystem("fake"), {
				manifestOptions: () => ({ platforms: "all" }),
			});
			const second = Object.assign(new FakeEcosystem("shelved"), {
				manifestOptions: () =>
					layout === Layout.PerSpec ? { layout: Layout.Flat } : { platforms: "linux" },
			});
			await expect(
				runBundle(specs, { layout, ecosystems: makeEcosystems(first, [second]) }),
			).rejects.toThrow(OutputError);
			expect(tempRequests).toBe(0);
			expect(existsSync(join(workDir, "out"))).toBe(false);
		},
	);

	const readManifest = (): Record<string, any> =>
		JSON.parse(readFileSync(join(workDir, "out", "bundle-manifest.json"), "utf8"));

	it("retains the checked manifest options if another adapter mutates the source", async () => {
		const targets = ["linux"];
		const first = Object.assign(new FakeEcosystem("fake"), {
			manifestOptions: () => ({ targets }),
		});
		const second = Object.assign(new FakeEcosystem("shelved"), {
			manifestOptions() {
				targets.push("windows");
				return {};
			},
		});
		await runBundle(specs, { layout: Layout.Dir, ecosystems: makeEcosystems(first, [second]) });
		expect(readManifest().options.targets).toEqual(["linux"]);
	});

	describe("when both ecosystems serve app-1.0.0.tgz with different bytes", () => {
		const run = (layout: BundleOptions["layout"]) => {
			const registries = layerRegistries({
				fake: servingApp("from fake"),
				shelved: servingApp("from shelved"),
			});
			return Effect.runPromise(
				bundleWithRegistries(specs, { layout, ecosystems }, registries),
			);
		};

		const nested = "app/app-1.0.0.tgz";
		const fake = Buffer.from("from fake");
		const shelved = Buffer.from("from shelved");

		it.each([
			["dir", nested],
			["flat", "app@1.0.0.tgz"],
		] as const)(
			"writes each ecosystem's bytes to its own directory under %s",
			async (layout, file) => {
				await run(layout);
				expect(readFileSync(join(workDir, "out", "fake", file))).toEqual(fake);
				expect(readFileSync(join(workDir, "out", "shelved", file))).toEqual(shelved);
			},
		);

		it("keeps each ecosystem's bytes under its own path in the single archive", async () => {
			const result = await run("single");
			expect(await packedTarballs(defined(result.artifacts[0]).path)).toEqual([
				{ type: "File", path: `fake/${nested}`, bytes: fake },
				{ type: "File", path: `shelved/${nested}`, bytes: shelved },
			]);
		});

		it("packs each ecosystem's bytes into its own per-spec archive", async () => {
			await run("per-spec");
			expect(await packedTarballs(join(workDir, "out", "app@1.0.0.tgz"))).toEqual([
				{ type: "File", path: nested, bytes: fake },
			]);
			expect(await packedTarballs(join(workDir, "out", "shelved+app@1.0.0.tgz"))).toEqual([
				{ type: "File", path: nested, bytes: shelved },
			]);
		});
	});

	it("stores each ecosystem's tree in a directory named for its id, the default's included", async () => {
		await runBundle(specs, { layout: "dir", ecosystems });

		expect
			.soft(readdirSync(join(workDir, "out")).toSorted())
			.toEqual(["IMPORT.md", "bundle-manifest.json", "fake", "shelved"]);
		for (const name of names) {
			expect
				.soft(readdirSync(join(workDir, "out", "fake", name)))
				.toEqual([`${name}-1.0.0.tgz`]);
			expect
				.soft(readdirSync(join(workDir, "out", "shelved", name)))
				.toEqual([`${name}-1.0.0.tgz`]);
		}
		expect
			.soft(
				readManifest().packages.flatMap((entry: any) =>
					entry.files.map((file: any) => file.path),
				),
			)
			.toEqual([
				...names.map((name) => `fake/${name}/${name}-1.0.0.tgz`),
				...names.map((name) => `shelved/${name}/${name}-1.0.0.tgz`),
			]);
	});

	it("packs both nested trees into a single archive", async () => {
		const result = await runBundle(specs, { layout: "single", ecosystems });

		expect(await entriesOf(defined(result.artifacts[0]).path)).toEqual(
			expect.arrayContaining([
				"IMPORT.md",
				"bundle-manifest.json",
				"fake/app/app-1.0.0.tgz",
				"shelved/app/app-1.0.0.tgz",
			]),
		);
	});

	it("keeps each ecosystem's flat files in its own directory, so one file name does not collide", async () => {
		const result = await runBundle(specs, { layout: "flat", ecosystems });
		const flat = [
			...names.map((name) => `fake/${name}@1.0.0.tgz`),
			...names.map((name) => `shelved/${name}@1.0.0.tgz`),
		];

		for (const id of ["fake", "shelved"]) {
			expect
				.soft(readdirSync(join(workDir, "out", id)))
				.toEqual(names.map((name) => `${name}@1.0.0.tgz`));
		}
		expect
			.soft(
				readManifest().packages.flatMap((entry: any) =>
					entry.files.map((file: any) => file.path),
				),
			)
			.toEqual(flat);
		expect
			.soft(
				result.artifacts
					.filter((artifact) => artifact.packageCount === 1)
					.map((artifact) => artifact.path),
			)
			.toEqual(flat.map((file) => join(workDir, "out", ...file.split("/"))));
		expect.soft(result.artifacts.every((artifact) => existsSync(artifact.path))).toBe(true);
	});

	it("names each per-spec archive for its root as printed, side by side, and fills it from that root's own tree", async () => {
		const result = await runBundle(specs, { ecosystems });
		const packed = async (archive: string): Promise<ReadonlyArray<string>> => {
			const artifact = result.artifacts.find((candidate) => candidate.path.endsWith(archive));
			const entries = await entriesOf(defined(artifact).path);
			return entries.filter((entry) => entry.endsWith(".tgz"));
		};

		expect
			.soft(readdirSync(join(workDir, "out")).toSorted())
			.toEqual(["app@1.0.0.tgz", "shelved+app@1.0.0.tgz"]);
		expect
			.soft(await packed(join("out", "app@1.0.0.tgz")))
			.toEqual(names.map((name) => `${name}/${name}-1.0.0.tgz`));
		expect
			.soft(await packed("shelved+app@1.0.0.tgz"))
			.toEqual(names.map((name) => `${name}/${name}-1.0.0.tgz`));
	});

	it("records each file in the manifest under its own ecosystem's keys", async () => {
		await runBundle(specs, { layout: "dir", ecosystems });

		expect(
			readManifest().packages.map((entry: any) => [
				entry.ecosystem,
				Object.keys(entry.files[0]).filter((key) => key.endsWith("Checksums")),
			]),
		).toEqual([
			...names.map(() => ["fake", ["fakeChecksums"]]),
			...names.map(() => ["shelved", ["shelvedChecksums"]]),
		]);
	});

	it("labels each download by the print rule and the package's own formatter", async () => {
		const routed = makeEcosystems(new FakeEcosystem("fake"), [
			new FakeEcosystem("pinned", { separator: "==" }),
		]);
		const labels: Array<string> = [];
		const progress = Progress.layerCallback((event) => {
			if (event._tag !== "DownloadStarted" && event._tag !== "DownloadCompleted") return;
			labels.push(`${event._tag} ${event.ecosystem} ${event.label}`);
		});
		await Effect.runPromise(
			bundleEffect(
				["app@1.0.0", "pinned:app@1.0.0"],
				{ layout: "dir", ecosystems: routed },
				{},
				catalog,
				progress,
			),
		);

		expect(labels.toSorted()).toEqual(
			["DownloadCompleted", "DownloadStarted"].flatMap((tag) => [
				`${tag} fake app@1.0.0`,
				`${tag} fake lib@1.0.0`,
				`${tag} fake util@1.0.0`,
				`${tag} pinned pinned:app==1.0.0`,
				`${tag} pinned pinned:lib==1.0.0`,
				`${tag} pinned pinned:util==1.0.0`,
			]),
		);
	});

	it("writes a section of the import guide for each ecosystem, under its directory, counting its own packages", async () => {
		await runBundle([...specs, "other@1.0.0"], { layout: "dir", ecosystems });
		const guide = readFileSync(join(workDir, "out", "IMPORT.md"), "utf8");

		expect.soft(guide).toContain("`fake/`: 4 fake package(s), laid out as dir.");
		expect.soft(guide).toContain("`shelved/`: 3 shelved package(s), laid out as dir.");
		expect.soft(guide).toContain("## fake/\n\n### Importing from fake\n\nCopy ./fake across.");
		expect
			.soft(guide)
			.toContain("## shelved/\n\n### Importing from shelved\n\nCopy ./shelved across.");
	});

	describe("with an index beside each tree", () => {
		const indexed = makeEcosystems(new FakeEcosystem("fake", { indexed: true }), [
			new FakeEcosystem("shelved", { indexed: true }),
		]);
		const listing = names.map((name) => `${name}@1.0.0`).join("\n");

		it("includes every nested directory, payload and generated index in recursive output entries", async () => {
			const outDir = join(workDir, "out");
			const options = {
				...defaultBundleOptions,
				ecosystems: indexed,
				layout: "dir",
				outDir,
				toolVersion: "test",
				concurrency: 4,
			} as const;
			const dry = await runBundle(specs, { ...options, dryRun: true });
			const entries = outputEntries(dry.resolution, options, "recursive");
			await runBundle(specs, options);
			const written = readdirSync(outDir, { recursive: true, withFileTypes: true }).map(
				(entry) => {
					const path = relative(outDir, join(entry.parentPath, entry.name))
						.split(sep)
						.join("/");
					return entry.isDirectory() ? path + "/" : path;
				},
			);
			expect(entries).toContain("fake/index.txt");
			expect(entries).toEqual(written.toSorted());
		});

		it.each(["dir", "single"] as const)(
			"writes each ecosystem's index into its own directory under %s",
			async (layout) => {
				const result = await runBundle(specs, { layout, ecosystems: indexed });
				const read =
					layout === "dir"
						? (path: string) => readFileSync(join(workDir, "out", path), "utf8")
						: await (async () => {
								const entries = await readTar(defined(result.artifacts[0]).path);
								return (path: string) =>
									new TextDecoder().decode(
										entries.find((entry) => entry.path === path)?.bytes,
									);
							})();

				expect.soft(read("fake/index.txt")).toBe(`${listing}\n`);
				expect.soft(read("shelved/index.txt")).toBe(`${listing}\n`);
			},
		);

		it("writes a root's index at the root of its per-spec archive", async () => {
			const result = await runBundle(specs, { ecosystems: indexed });

			const archives = await Promise.all(
				result.artifacts.map((artifact) => entriesOf(artifact.path)),
			);

			expect(archives.map((entries) => entries.includes("index.txt"))).toEqual([true, true]);
		});

		it("writes no index under flat", async () => {
			await runBundle(specs, { layout: "flat", ecosystems: indexed });

			expect(readdirSync(join(workDir, "out", "fake"))).not.toContain("index.txt");
		});
	});

	describe("the entries a dry run plans", () => {
		it.each(["per-spec", "single", "dir", "flat"] as const)(
			"are the entries a run writes, under %s",
			async (layout) => {
				const dry = await runBundle(specs, { layout, ecosystems, dryRun: true });
				const options = {
					...defaultBundleOptions,
					ecosystems,
					layout,
					outDir: "",
					toolVersion: "test",
					concurrency: 4,
				};
				await runBundle(specs, { layout, ecosystems });
				const written = readdirSync(join(workDir, "out"), { withFileTypes: true }).map(
					(entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name),
				);

				expect(outputEntries(dry.resolution, options)).toEqual(written.toSorted());
			},
		);

		it("leave out an archive the run was told to skip", async () => {
			const dry = await runBundle(specs, { ecosystems, dryRun: true });
			const skipExisting = new Set(["app@1.0.0.tgz"]);
			await runBundle(specs, { ecosystems, skipExisting });
			const options = {
				...defaultBundleOptions,
				ecosystems,
				outDir: "",
				toolVersion: "test",
				concurrency: 4,
				skipExisting,
			};

			expect.soft(outputEntries(dry.resolution, options)).toEqual(["shelved+app@1.0.0.tgz"]);
			expect
				.soft(outputEntries(dry.resolution, options, "recursive"))
				.toEqual(["shelved+app@1.0.0.tgz"]);
			expect.soft(readdirSync(join(workDir, "out"))).toEqual(["shelved+app@1.0.0.tgz"]);
		});
	});

	describe("when a prefixed archive name is another root's name", () => {
		const prefixed: Catalog = { ...catalog, "shelved+app": { "1.0.0": {} } };

		it("refuses before anything is downloaded, and names both", async () => {
			const failure = await Effect.runPromise(
				bundleEffect(
					["shelved+app@1.0.0", "shelved:app@1.0.0"],
					{ ecosystems },
					{},
					prefixed,
				).pipe(Effect.flip),
			);

			expect.soft(failure).toBeInstanceOf(OutputError);
			expect
				.soft(String(failure))
				.toContain(
					"shelved+app@1.0.0 and shelved:app@1.0.0 would both be shelved+app@1.0.0.tgz",
				);
			expect.soft(readdirSync(workDir)).not.toContain("out");
		});
	});
});

describe("bundle — one ecosystem with an index", () => {
	it("writes the index at the root of the tree, with no directory for the ecosystem", async () => {
		await runBundle(["app@1.0.0"], {
			layout: "dir",
			ecosystems: makeEcosystems(new FakeEcosystem("fake", { indexed: true })),
		});

		expect
			.soft(readdirSync(join(workDir, "out")).toSorted())
			.toEqual(["IMPORT.md", "app", "bundle-manifest.json", "index.txt", "lib", "util"]);
		expect
			.soft(readFileSync(join(workDir, "out", "index.txt"), "utf8"))
			.toBe("app@1.0.0\nlib@1.0.0\nutil@1.0.0\n");
	});
});

describe("bundle — the manifest", () => {
	it("records every package with its checksums and the reason it is present", async () => {
		const result = await runBundle(["app@1.0.0"], { layout: "dir" });
		const manifest = JSON.parse(
			readFileSync(join(workDir, "out", "bundle-manifest.json"), "utf8"),
		) as Record<string, any>;

		expect(manifest.tool.name).toBe("packall");
		expect(manifest.requested).toEqual(["app@1.0.0"]);
		expect(manifest.totals.packages).toBe(3);

		const util = manifest.packages.find((p: any) => p.name === "util");
		expect(util.files[0].path).toBe("util/util-1.0.0.tgz");
		expect(util.files[0].fakeChecksums).toEqual([expect.stringMatching(/^sha512:/)]);
		expect(util.reasons).toEqual(["prod:lib@1.0.0"]);

		// The ecosystem's own options sit between the layout and the run's.
		expect(Object.keys(manifest.options)).toEqual([
			"layout",
			"fakeSkips",
			"platformThreshold",
			"allVersions",
			"includePrerelease",
			"integrityVerified",
		]);
		expect(result.artifacts).toHaveLength(1);
	});

	it("stores and records a file under the name the registry served it as", async () => {
		const renamed: Catalog = { app: { "1.0.0": { filename: "app-1.0.0-build.tgz" } } };
		await runBundle(["app@1.0.0"], { layout: "dir" }, {}, renamed);
		const manifest = JSON.parse(
			readFileSync(join(workDir, "out", "bundle-manifest.json"), "utf8"),
		) as Record<string, any>;

		expect(readdirSync(join(workDir, "out", "app"))).toEqual(["app-1.0.0-build.tgz"]);
		expect(defined(manifest.packages[0]).files).toEqual([
			expect.objectContaining({
				filename: "app-1.0.0-build.tgz",
				path: "app/app-1.0.0-build.tgz",
			}),
		]);
	});
});

describe("bundle — the registry that answered", () => {
	const SECOND = "https://second.test/";
	const mirrors: Catalog = { private: { "1.0.0": { content: "second's" } } };

	const readManifest = (): Record<string, any> =>
		JSON.parse(readFileSync(join(workDir, "out", "bundle-manifest.json"), "utf8"));

	it("names the fallback registry on the package it served, and only there", async () => {
		const result = await runBundle(
			["app@1.0.0", "private@1.0.0"],
			{ layout: "dir", registryFallback: true },
			{ mirrors: { [SECOND]: mirrors } },
		);
		const manifest = readManifest();

		expect.soft(manifest.registries).toEqual({ fake: { url: "https://fake.registry.test/" } });
		expect
			.soft(
				manifest.packages.map((entry: any) => [
					entry.name,
					entry.registry,
					entry.files[0].url,
				]),
			)
			.toEqual([
				["app", undefined, "https://fake.registry.test/app/app-1.0.0.tgz"],
				["lib", undefined, "https://fake.registry.test/lib/lib-1.0.0.tgz"],
				["private", SECOND, `${SECOND}private/private-1.0.0.tgz`],
				["util", undefined, "https://fake.registry.test/util/util-1.0.0.tgz"],
			]);
		expect
			.soft(result.sizes?.get("fake:private@1.0.0"))
			.toEqual([manifest.packages[2].files[0].bytes]);
	});

	it("names the first root's registry for its ecosystem, even when another answered", async () => {
		await runBundle(
			["private@1.0.0", "app@1.0.0"],
			{ layout: "dir", registryFallback: true },
			{ mirrors: { [SECOND]: mirrors } },
		);

		expect(readManifest().registries).toEqual({ fake: { url: "https://fake.registry.test/" } });
	});

	it("names the registry that answered for a package a lockfile pins", async () => {
		const pinned = lockedTree({
			roots: [
				{ prod: "app@1.0.0", specifier: "^1.0.0" },
				{ prod: "private@1.0.0", specifier: "1.0.0" },
			],
			packages: {
				"app@1.0.0": ["lib@1.0.0"],
				"lib@1.0.0": ["util@1.0.0"],
				"util@1.0.0": [],
				"private@1.0.0": [],
			},
		});
		const { service } = makeFakeRegistry(catalog, { mirrors: { [SECOND]: mirrors } });
		await Effect.runPromise(
			bundleLocked(pinned, {
				...defaultBundleOptions,
				ecosystems: fakeEcosystems,
				layout: "dir",
				outDir: join(workDir, "out"),
				toolVersion: "test",
				registryFallback: true,
			}).pipe(
				Effect.provide(
					Layer.mergeAll(
						layerServing(service),
						Progress.layerSilent,
						layerArchiver,
						NodeServices.layer,
						NodeCrypto.layerDigest,
						layerFileSystem,
					),
				),
			),
		);
		const manifest = readManifest();

		expect.soft(manifest.packages.map((entry: any) => [entry.name, entry.registry])).toEqual([
			["app", undefined],
			["lib", undefined],
			["private", SECOND],
			["util", undefined],
		]);
		expect.soft(manifest.totals.packages).toBe(4);
	});
});

describe("bundle — integrity", () => {
	it("fails rather than writing a tarball that does not match its checksum", async () => {
		await expect(
			runBundle(["bad@1.0.0"], {}, {}, { bad: { "1.0.0": { corruptIntegrity: true } } }),
		).rejects.toThrow(IntegrityError);
	});

	it("reports, but does not fail on, a package with no checksum", async () => {
		const result = await runBundle(
			["plain@1.0.0"],
			{},
			{},
			{ plain: { "1.0.0": { noIntegrity: true } } },
		);
		expect(result.unverified).toEqual(["fake:plain@1.0.0"]);
	});

	it("skips checking entirely with --no-verify", async () => {
		const result = await runBundle(
			["bad@1.0.0"],
			{ verifyIntegrity: false },
			{},
			{ bad: { "1.0.0": { corruptIntegrity: true } } },
		);
		expect(result.artifacts).toHaveLength(1);
	});
});

describe("bundle — a package with several files", () => {
	const archive = "the archive";
	const wheel = "the wheel, which is longer";
	const loose = "the one with no checksum";
	const pair = [
		{ filename: "kit-1.0.0.tgz", content: archive },
		{ filename: "kit-1.0.0.whl", content: wheel },
	] as const;
	const published: Catalog = {
		kit: {
			"1.0.0": {
				dependencies: { util: "1.0.0" },
				files: [...pair, { filename: "kit-1.0.0.egg", content: loose, noIntegrity: true }],
			},
		},
		util: { "1.0.0": {} },
	};
	const sizes = [archive.length, wheel.length, loose.length];

	const run = (overrides: Partial<BundleOptions> = {}): Promise<BundleResult> =>
		runBundle(["kit@1.0.0"], overrides, {}, published);

	const readManifest = (): Record<string, any> =>
		JSON.parse(readFileSync(join(workDir, "out", "bundle-manifest.json"), "utf8"));

	async function twoFiles() {
		const registry = { kit: { "1.0.0": { files: pair } } };
		const { resolution } = await runBundle(["kit@1.0.0"], { dryRun: true }, {}, registry);
		const kit = defined(resolution.packages[0]);
		const [a, b] = kit.manifest.dists;
		const dists: [PackageDist, PackageDist] = [a, defined(b)];
		const manifest = { ...kit.manifest, dists };
		const outDir = join(workDir, "out");
		const options = {
			...defaultBundleOptions,
			toolVersion: "test",
			layout: Layout.Dir,
			outDir,
			ecosystems: fakeEcosystems,
		};
		const storage = bundleStorage(layerFakeRegistry(registry));
		return {
			options,
			storage,
			dists,
			resolution: { ...resolution, packages: [{ ...kit, manifest }] },
		};
	}

	function checkPair(outDir: string) {
		for (const { filename, content } of pair) {
			expect.soft(readFileSync(join(outDir, "kit", filename), "utf8")).toBe(content);
		}
	}

	describe.each(["direct", "prepared"])("%s manifest report", (api) => {
		it.each([false, true])(
			"keeps projected metadata and requests (mutate=%s)",
			async (mutate) => {
				const { resolution, options, storage } = await twoFiles();
				const kit = defined(resolution.packages[0]);
				const roots = [...resolution.roots];
				const reasons = [...kit.reasons];
				const input = { ...resolution, roots, packages: [{ ...kit, reasons }] };
				const digest = createHash("sha512").update(archive).digest("base64");
				const other = createHash("sha512").update(wheel).digest("base64");
				const cached = { sha512: digest };
				const adapter = Object.assign(new FakeEcosystem("fake"), {
					manifestEntry(dist: PackageDist) {
						return dist.filename === pair[0].filename ? cached : { sha512: other };
					},
					manifestOptions() {
						if (mutate) {
							cached.sha512 = other;
							roots.length = 0;
							reasons.length = 0;
						}
						return {};
					},
				});
				const write = writeResolved(api, input, {
					...options,
					ecosystems: makeEcosystems(adapter),
				});
				await Effect.runPromise(write.pipe(Effect.provide(storage)));
				checkPair(options.outDir);
				expect(readManifest()).toMatchObject({
					requested: ["kit@1.0.0"],
					roots: [{ spec: "kit@1.0.0", versions: ["1.0.0"], packageCount: 1 }],
					options: { integrityVerified: true },
					packages: [
						{
							reasons: ["root:kit@1.0.0"],
							files: [{ sha512: digest }, { sha512: other }],
						},
					],
				});
			},
		);
	});

	it("checks the raw file contribution before manifestOptions can clear a hidden field", async () => {
		const { resolution, options, storage } = await twoFiles();
		const cached = Object.defineProperty({}, "bytes", { value: 1, configurable: true });
		const adapter = Object.assign(new FakeEcosystem("fake"), {
			manifestEntry: () => cached,
			manifestOptions() {
				Reflect.deleteProperty(cached, "bytes");
				return {};
			},
		});
		const seen: unknown[] = [];
		const prepared = prepareResolved(
			resolution,
			{ ...options, ecosystems: makeEcosystems(adapter) },
			false,
			{
				check() {},
				checkManifest() {},
				checkExtension(kind, fields) {
					if (kind === "file" && Object.hasOwn(fields, "bytes")) {
						seen.push(fields);
						throw new TypeError("unexpected field");
					}
				},
			},
		);
		await expect(
			Effect.runPromise(prepared.write.pipe(Effect.provide(storage))),
		).rejects.toThrow(OutputError);
		expect(seen[0]).toBe(cached);
		expect(existsSync(options.outDir)).toBe(false);
	});

	it.each(["direct", "prepared"])(
		"keeps %s file identities when manifestOptions reverses dists",
		async (api) => {
			const { resolution, options, storage, dists } = await twoFiles();
			const adapter = Object.assign(new FakeEcosystem("fake"), {
				manifestOptions() {
					dists.reverse();
					return {};
				},
			});
			const context = { ...options, ecosystems: makeEcosystems(adapter) };
			const write = writeResolved(api, resolution, context);
			await Effect.runPromise(write.pipe(Effect.provide(storage)));
			checkPair(options.outDir);
			const manifest = readManifest();
			expect(manifest.options.integrityVerified).toBe(true);
			expect(manifest.packages[0].files).toEqual(
				pair.map(({ filename, content }) => ({
					filename,
					path: `kit/${filename}`,
					url: `https://fake.registry.test/kit/${filename}`,
					bytes: content.length,
					fakeChecksums: [
						`sha512:${createHash("sha512").update(content).digest("base64")}`,
					],
				})),
			);
		},
	);

	it("keeps file report paths paired with verified bytes when dists reverse after preparation", async () => {
		const { resolution, options, storage, dists } = await twoFiles();
		const prepared = prepareFileBundle({
			...options,
			managers: [],
			engine: { resolution, ecosystems: fakeEcosystems, requestIds: [0] },
		});
		dists.reverse();
		await Effect.runPromise(prepared.write.pipe(Effect.provide(storage)));
		checkPair(options.outDir);
		const report = JSON.parse(readFileSync(join(options.outDir, "bundle-files.json"), "utf8"));
		expect(report.files).toEqual(
			pair.map(({ filename, content }) => ({
				registration: "fake",
				path: `kit/${filename}`,
				bytes: content.length,
				verified: true,
			})),
		);
	});

	it("downloads both files of one version and places them at their manifest paths", async () => {
		const { service, log } = makeFakeRegistry({ kit: { "1.0.0": { files: pair } } });
		await Effect.runPromise(
			bundleWithRegistries(["kit@1.0.0"], { layout: "dir" }, layerServing(service)),
		);

		expect(log.downloads).toEqual(["kit@1.0.0", "kit@1.0.0"]);
		expect(readManifest().packages).toMatchObject([
			{
				name: "kit",
				version: "1.0.0",
				files: pair.map(({ filename, content }) => ({
					path: `kit/${filename}`,
					bytes: content.length,
				})),
			},
		]);
		for (const { filename, content } of pair) {
			expect(readFileSync(join(workDir, "out", "kit", filename), "utf8")).toBe(content);
		}
	});

	it("stages each file with its own bytes", async () => {
		await run({ layout: "dir" });
		const read = (file: string): string =>
			readFileSync(join(workDir, "out", "kit", file), "utf8");

		expect.soft(read("kit-1.0.0.tgz")).toBe(archive);
		expect.soft(read("kit-1.0.0.whl")).toBe(wheel);
		expect.soft(read("kit-1.0.0.egg")).toBe(loose);
	});

	it.each([
		{ layout: "single", inArchive: true },
		{ layout: "per-spec", inArchive: true },
		{ layout: "dir", inArchive: false },
	] as const)("lays out every file in $layout layout", async ({ layout, inArchive }) => {
		const result = await run({ layout });
		const files = inArchive
			? (await entriesOf(defined(result.artifacts[0]).path)).filter((entry) =>
					entry.startsWith("kit/kit-"),
				)
			: readdirSync(join(workDir, "out", "kit")).map((file) => `kit/${file}`);

		expect(files.toSorted()).toEqual([
			"kit/kit-1.0.0.egg",
			"kit/kit-1.0.0.tgz",
			"kit/kit-1.0.0.whl",
		]);
	});

	it("writes every file into a flat directory, and reports each with its own size", async () => {
		const result = await run({ layout: "flat" });
		const flat = ["kit@1.0.0.tgz", "kit@1.0.0.whl", "kit@1.0.0.egg"];

		expect
			.soft(readdirSync(join(workDir, "out")).filter((file) => file.startsWith("kit@")))
			.toEqual(flat.toSorted());
		expect
			.soft(
				result.artifacts.flatMap((artifact) => {
					const file = artifact.path.split(/[/\\]/).pop() ?? "";
					return file.startsWith("kit@") ? { file, bytes: artifact.bytes } : [];
				}),
			)
			.toEqual(flat.map((file, index) => ({ file, bytes: sizes[index] })));
		expect
			.soft(
				readManifest().packages.flatMap((entry: any) =>
					entry.files.map((file: any) => file.path),
				),
			)
			.toEqual([...flat, "util@1.0.0.tgz"]);
	});

	it("refuses a flat layout when two of a package's files want one name", async () => {
		const twins: Catalog = {
			pair: { "1.0.0": { files: [{ filename: "a.tgz" }, { filename: "b.tgz" }] } },
		};

		await expect(runBundle(["pair@1.0.0"], { layout: "flat" }, {}, twins)).rejects.toThrow(
			OutputError,
		);
	});

	it("records one entry for the package with each of its files, and counts it once", async () => {
		await run({ layout: "dir" });
		const manifest = readManifest();
		const kit = manifest.packages.filter((entry: any) => entry.name === "kit");
		const files = defined(kit[0]).files;

		expect.soft(kit).toHaveLength(1);
		expect
			.soft(files.map((file: any) => file.path))
			.toEqual(["kit/kit-1.0.0.tgz", "kit/kit-1.0.0.whl", "kit/kit-1.0.0.egg"]);
		expect
			.soft(files.map((file: any) => file.url))
			.toEqual([
				"https://fake.registry.test/kit/kit-1.0.0.tgz",
				"https://fake.registry.test/kit/kit-1.0.0.whl",
				"https://fake.registry.test/kit/kit-1.0.0.egg",
			]);
		expect.soft(files.map((file: any) => file.fakeChecksums.length)).toEqual([1, 1, 0]);
		expect.soft(files.map((file: any) => file.bytes)).toEqual(sizes);
		expect.soft(defined(kit[0]).reasons).toEqual(["root:kit@1.0.0"]);
		expect.soft(manifest.packages).toHaveLength(2);
		expect.soft(manifest.totals.packages).toBe(2);
		expect.soft(manifest.roots[0].packageCount).toBe(2);
	});

	it("reports the package unverified once, with how many of its files had no checksum", async () => {
		const result = await run();

		expect.soft(result.unverified).toEqual(["fake:kit@1.0.0"]);
		expect.soft([...result.unverifiedFiles]).toEqual([["fake:kit@1.0.0", 1]]);
	});

	it("checks each file against its own checksum, and names the one that fails", async () => {
		const tampered: Catalog = {
			kit: {
				"1.0.0": {
					files: [
						{ filename: "kit-1.0.0.tgz" },
						{ filename: "kit-1.0.0.whl", corruptIntegrity: true },
					],
				},
			},
		};

		await expect(runBundle(["kit@1.0.0"], {}, {}, tampered)).rejects.toThrow(
			/Integrity check failed for kit-1\.0\.0\.whl of kit@1\.0\.0/,
		);
	});

	it("counts packages in its progress, and a package's bytes across its files", async () => {
		const completed: Array<Record<string, unknown>> = [];
		const progress = Progress.layerCallback((event) => {
			if (event._tag !== "DownloadCompleted") return;
			completed.push({ name: event.name, bytes: event.bytes, total: event.totalCount });
		});
		await Effect.runPromise(bundleEffect(["kit@1.0.0"], {}, {}, published, progress));

		expect.soft(completed).toHaveLength(2);
		expect.soft(completed).toContainEqual({
			name: "kit",
			bytes: sizes.reduce((sum, size) => sum + size, 0),
			total: 2,
		});
	});
});

describe("bundle — the working directory is never touched", () => {
	it("removes its staging directory on success", async () => {
		await runBundle(["app@1.0.0"]);
		expect(stagingEntries()).toEqual([]);
	});

	// The original tool's worst habit: crashing mid-run and leaving a partial
	// tree behind in whatever directory you happened to be standing in.
	it("removes its staging directory when the run fails", async () => {
		await expect(
			runBundle(["bad@1.0.0"], {}, {}, { bad: { "1.0.0": { corruptIntegrity: true } } }),
		).rejects.toThrow("Integrity check failed for bad@1.0.0");
		expect(stagingEntries()).toEqual([]);
	});

	// This is the Ctrl-C path. `NodeRuntime.runMain` turns SIGINT into exactly
	// this — an interrupt of the main fiber — so asserting on the interrupt
	// covers the half of it that is our code. The signal delivery itself belongs
	// to the runtime, and cannot be tested from a spawned child on Windows:
	// `child.kill("SIGINT")` there maps to `TerminateProcess`, which runs no
	// handler at all.
	it("removes its staging directory when the run is interrupted mid-download", async () => {
		await Effect.runPromise(
			Effect.gen(function* () {
				const downloading = yield* Deferred.make<void>();
				// Never completed: every download stays in flight until the interrupt.
				const release = yield* Deferred.make<void>();
				const fiber = yield* bundleEffect(
					["app@1.0.0"],
					{},
					{
						downloadGate: Deferred.succeed(downloading, undefined).pipe(
							Effect.andThen(Deferred.await(release)),
						),
					},
				).pipe(Effect.forkChild);

				yield* Deferred.await(downloading);
				expect(stagingEntries()).toHaveLength(1);

				yield* Fiber.interrupt(fiber);
				expect(stagingEntries()).toEqual([]);
			}),
		);
	});
});

function contextWithFlags(options: BundleContext, shape: string): BundleContext {
	if (shape === "plain") return options;
	if (shape === "non-enumerable") {
		return Object.defineProperties(
			{ ...options },
			{
				dryRun: { enumerable: false },
				verifyIntegrity: { enumerable: false },
			},
		);
	}
	const { dryRun, verifyIntegrity, ...rest } = options;
	class Flags {
		get dryRun() {
			return dryRun;
		}
		get verifyIntegrity() {
			return verifyIntegrity;
		}
	}
	return Object.assign(new Flags(), rest);
}

const wrongChecksum = () => ({
	algorithm: "sha256",
	encoding: "hex" as const,
	digest: "00".repeat(32),
});

function withWrongChecksum(resolution: Resolution, readHashes = () => [wrongChecksum()]) {
	const first = defined(resolution.packages[0]);
	const dist = {
		...first.manifest.dists[0],
		get hashes() {
			return readHashes();
		},
	};
	const manifest = { ...first.manifest, dists: [dist] as const };
	return {
		...resolution,
		packages: [{ ...first, manifest }, ...resolution.packages.slice(1)],
	};
}

describe("bundle — output directory safety", () => {
	async function preparedFlat() {
		const outDir = join(workDir, "out");
		const options: BundleContext = {
			...defaultBundleOptions,
			ecosystems: fakeEcosystems,
			outDir,
			toolVersion: "test",
			layout: "flat",
		};
		const { resolution } = await runBundle(["app@1.0.0"], { ...options, dryRun: true });
		mkdirSync(outDir, { recursive: true });
		const storage = bundleStorage(layerFakeRegistry(catalog));
		return { resolution, options, storage, outDir };
	}

	it("preserves non-enumerable registry evidence when capturing distributions", async () => {
		const { options, resolution, storage } = await preparedFlat();
		const app = defined(resolution.packages[0]);
		Object.defineProperty(resolution, "roots", { enumerable: false });
		Object.defineProperty(app, "registry", { enumerable: false });
		Object.defineProperty(app.manifest, "name", { enumerable: false });
		Object.defineProperty(app.manifest.dists[0], "hashes", { enumerable: false });
		const result = await Effect.runPromise(
			bundleResolved(resolution, options).pipe(Effect.provide(storage)),
		);
		expect(result.unverified).toEqual([]);
		expect(result.resolution.packages[0]).toMatchObject({
			registry: app.registry,
			manifest: { name: app.manifest.name },
		});
	});

	describe.each(["direct", "prepared"])("%s checksum verification", (api) => {
		it.each(["control", "getter", "array", "digest"])(
			"rejects the projected SHA-256 after manifestOptions runs (%s)",
			async (change) => {
				const { options, resolution, storage, outDir } = await preparedFlat();
				const hash = wrongChecksum();
				const expected = `sha256-${hash.digest}`;
				let hashes = [hash];
				const corrupt = withWrongChecksum(resolution, () => hashes);
				const adapter = Object.assign(new FakeEcosystem("fake"), {
					manifestOptions() {
						if (change === "getter") hashes = [];
						if (change === "array") hashes.length = 0;
						if (change === "digest") hash.digest = "ff".repeat(32);
						return {};
					},
				});
				const context = { ...options, ecosystems: makeEcosystems(adapter) };
				const write = writeResolved(api, corrupt, context);
				await expect(
					Effect.runPromise(write.pipe(Effect.provide(storage))),
				).rejects.toMatchObject({
					_tag: "IntegrityError",
					expected,
				});
				expect(stagingEntries()).toEqual([]);
				expect(readdirSync(outDir)).toEqual([]);
			},
		);
	});

	it("keeps the planned checksum when an engine file report is written later", async () => {
		const { options, resolution, storage, outDir } = await preparedFlat();
		const hashes = [wrongChecksum()];
		const prepared = prepareFileBundle({
			...options,
			managers: [],
			engine: {
				resolution: withWrongChecksum(resolution, () => hashes),
				ecosystems: fakeEcosystems,
				requestIds: [0],
			},
		});
		hashes.length = 0;
		await expect(
			Effect.runPromise(prepared.write.pipe(Effect.provide(storage))),
		).rejects.toThrow(IntegrityError);
		expect(readdirSync(outDir)).toEqual([]);
	});

	it.each(["skipExisting", "overwrite"])(
		"keeps archive collision checks when manifestOptions changes %s",
		async (key) => {
			const { options, resolution, storage, outDir } = await preparedFlat();
			const file = "bundle.tgz";
			writeFileSync(join(outDir, file), "keep");
			const decisions = new Set<string>();
			const adapter = Object.assign(new FakeEcosystem("fake"), {
				manifestOptions() {
					decisions.add(file);
					return {};
				},
			});
			const write = bundleResolved(resolution, {
				...options,
				layout: Layout.Single,
				ecosystems: makeEcosystems(adapter),
				[key]: decisions,
			});
			await expect(Effect.runPromise(write.pipe(Effect.provide(storage)))).rejects.toThrow(
				OutputError,
			);
			expect(decisions.has(file)).toBe(true);
			expect(tempRequests).toBe(0);
			expect(readFileSync(join(outDir, file), "utf8")).toBe("keep");
		},
	);

	async function changingVerification(initial: boolean) {
		const { options, resolution, storage, outDir } = await preparedFlat();
		let verify = initial;
		const adapter = Object.assign(new FakeEcosystem("fake"), {
			manifestOptions() {
				verify = !initial;
				return {};
			},
		});
		const input = {
			...options,
			ecosystems: makeEcosystems(adapter),
			get verifyIntegrity() {
				return verify;
			},
		};
		Object.defineProperty(input, "verifyIntegrity", { enumerable: false });
		const write = bundleResolved(withWrongChecksum(resolution), input).pipe(
			Effect.provide(storage),
		);
		return { write, input, outDir };
	}

	it("checks SHA-256 when manifestOptions changes verification to false", async () => {
		const { write, input, outDir } = await changingVerification(true);
		await expect(Effect.runPromise(write)).rejects.toThrow(IntegrityError);
		expect(input.verifyIntegrity).toBe(false);
		expect(stagingEntries()).toEqual([]);
		expect(readdirSync(outDir)).toEqual([]);
	});

	it("records the opt-out when manifestOptions changes verification to true", async () => {
		const { write, input, outDir } = await changingVerification(false);
		await Effect.runPromise(write);
		expect(input.verifyIntegrity).toBe(true);
		const path = join(outDir, "bundle-manifest.json");
		expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({
			options: { integrityVerified: false },
		});
	});

	it.each(["spec", "lock"])(
		"excludes transitive environments from a locked root with the %s first",
		async (first) => {
			const { options, storage, outDir } = await preparedFlat();
			const all = ["future", "current", "legacy"];
			const context: BundleContext = {
				...options,
				layout: "per-spec",
				ecosystems: fakeEcosystemsWith({ environments: all }),
			};
			const tree = lockedTree({
				roots: [
					{ prod: "app@1.0.0", specifier: "*" },
					{ prod: "lib@1.0.0", specifier: "*" },
				],
				packages: { "app@1.0.0": ["lib@1.0.0"], "lib@1.0.0": [] },
			});
			const [app, lib] = tree.roots;
			const lock = {
				...tree,
				roots: [defined(app), { ...defined(lib), requirement: "in:legacy@1.0.0" }],
			};
			const spec = "lib@1.0.0 if current";
			const resolution = await Effect.runPromise(
				planLocked(lock, { ...context, specs: [parseSpec(spec)] }).pipe(
					Effect.provide(storage),
				),
			);
			expect(resolution.packages.find((pkg) => pkg.name === "lib")?.environments).toEqual(
				all,
			);
			expect(resolution.roots.map((root) => root.environments)).toEqual([
				["current"],
				undefined,
				undefined,
			]);
			const roots = first === "lock" ? resolution.roots.toReversed() : resolution.roots;
			const prepared = prepareResolved({ ...resolution, roots }, context);
			await Effect.runPromise(prepared.write.pipe(Effect.provide(storage)));
			const manifest = await archiveManifest(join(outDir, "lib@1.0.0.tgz"));
			expect(manifest.requested).toEqual([first === "lock" ? "lib@1.0.0" : spec]);
			expect(manifest.roots[0]?.environments).toEqual(["current", "legacy"]);
			expect(manifest.options["fakeEnvironments"]).toEqual(["current", "legacy"]);
		},
	);

	it.each([
		["shared", "restricted"],
		["copied", "restricted"],
		["shared", "unrestricted"],
		["copied", "unrestricted"],
	])(
		"keeps both occurrences of a %s, %s pin but counts each environment once",
		async (identity, scope) => {
			const { options, storage, outDir } = await preparedFlat();
			const all = ["current", "legacy"];
			const context: BundleContext = {
				...options,
				layout: "per-spec",
				ecosystems: fakeEcosystemsWith({ environments: all }),
			};
			const tree = lockedTree({
				roots: [{ prod: "lib@1.0.0", specifier: "*" }],
				packages: { "lib@1.0.0": ["util@1.0.0"], "util@1.0.0": [] },
			});
			const root = defined(tree.roots[0]);
			const restricted = scope === "restricted";
			const pin = restricted ? { ...root, requirement: "in:current@1.0.0" } : root;
			const lock = { ...tree, roots: [pin, identity === "shared" ? pin : { ...pin }] };
			const spec = "lib@1.0.0 if current";
			const resolution = await Effect.runPromise(
				planLocked(lock, { ...context, specs: [parseSpec(spec)] }).pipe(
					Effect.provide(storage),
				),
			);
			expect(resolution.roots.map((request) => request.spec.raw)).toEqual([
				spec,
				"lib@1.0.0",
				"lib@1.0.0",
			]);
			for (const request of resolution.roots) {
				expect(request.closure).toEqual(["fake:lib@1.0.0", "fake:util@1.0.0"]);
			}
			const prepared = prepareResolved(resolution, context);
			await Effect.runPromise(prepared.write.pipe(Effect.provide(storage)));
			const manifest = await archiveManifest(join(outDir, "lib@1.0.0.tgz"));
			expect(manifest.requested).toEqual([spec]);
			expect(manifest.roots).toEqual([
				{
					spec,
					versions: ["1.0.0"],
					packageCount: 2,
					...(restricted ? { environments: ["current"] } : {}),
				},
			]);
			expect(manifest.options["fakeEnvironments"]).toEqual(restricted ? ["current"] : all);
		},
	);

	it.each([
		[["legacy"], undefined],
		[undefined, ["legacy"]],
	] as const)(
		"keeps a per-spec target unrestricted when its roots name %j and %j",
		async (first, second) => {
			const { resolution, options, storage, outDir } = await preparedFlat();
			const root = defined(resolution.roots[0]);
			const roots = [
				{ ...root, environments: first },
				{ ...root, environments: second },
			];
			const all = ["current", "legacy"];
			const prepared = prepareResolved(
				{ ...resolution, roots },
				{
					...options,
					layout: "per-spec",
					ecosystems: fakeEcosystemsWith({ environments: all }),
				},
			);
			await Effect.runPromise(prepared.write.pipe(Effect.provide(storage)));
			const manifest = await archiveManifest(join(outDir, "app@1.0.0.tgz"));
			expect(manifest.roots[0]).not.toHaveProperty("environments");
			expect(manifest.options["fakeEnvironments"]).toEqual(all);
		},
	);

	describe.each(["plain", "non-enumerable", "inherited"])("%s context flags", (shape) => {
		it("prepares a dry run without staging or publishing", async () => {
			const { options, resolution, storage, outDir } = await preparedFlat();
			const input = contextWithFlags({ ...options, dryRun: true }, shape);
			const prepared = prepareResolved(resolution, input);
			expect(prepared.files.length).toBeGreaterThan(0);
			expect(await Effect.runPromise(prepared.write.pipe(Effect.provide(storage)))).toEqual(
				[],
			);
			expect(tempRequests).toBe(0);
			expect(readdirSync(outDir)).toEqual([]);
		});

		it("checks SHA-256 before publishing", async () => {
			const { options, resolution, storage, outDir } = await preparedFlat();
			const input = contextWithFlags({ ...options, verifyIntegrity: true }, shape);
			const prepared = prepareResolved(withWrongChecksum(resolution), input);
			await expect(
				Effect.runPromise(prepared.write.pipe(Effect.provide(storage))),
			).rejects.toThrow(IntegrityError);
			expect(stagingEntries()).toEqual([]);
			expect(readdirSync(outDir)).toEqual([]);
		});

		it("records an explicit opt-out on a real write", async () => {
			const { options, resolution, storage, outDir } = await preparedFlat();
			const input = contextWithFlags(
				{ ...options, dryRun: false, verifyIntegrity: false },
				shape,
			);
			const prepared = prepareResolved(resolution, input);
			const files = await Effect.runPromise(prepared.write.pipe(Effect.provide(storage)));
			const path = join(outDir, "bundle-manifest.json");
			expect(files).toContain(path);
			expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({
				options: { integrityVerified: false },
			});
		});
	});

	it.each(["skipExisting", "overwrite"])(
		"isolates a prepared flat write from later %s decisions",
		async (key) => {
			const { options, resolution, storage, outDir } = await preparedFlat();
			const file = "app@1.0.0.tgz";
			writeFileSync(join(outDir, file), "keep");
			const decisions = new Set<string>();
			const prepared = prepareResolved(resolution, { ...options, [key]: decisions });
			decisions.add(file);
			await expect(
				Effect.runPromise(prepared.write.pipe(Effect.provide(storage))),
			).rejects.toThrow(OutputError);
			expect(readFileSync(join(outDir, file), "utf8")).toBe("keep");
			expect(readdirSync(outDir)).toEqual([file]);
		},
	);

	it.each(["skipExisting", "overwrite"])(
		"ignores undeclared %s options in a files bundle",
		async (key) => {
			const { options, resolution, storage, outDir } = await preparedFlat();
			const file = "IMPORT.md";
			writeFileSync(join(outDir, file), "keep");
			const wider = {
				...options,
				managers: [],
				engine: { resolution, ecosystems: fakeEcosystems, requestIds: [0] },
				[key]: new Set([file]),
			};
			const prepared = prepareFileBundle(wider);
			await expect(
				Effect.runPromise(prepared.write.pipe(Effect.provide(storage))),
			).rejects.toThrow(OutputError);
			expect(readFileSync(join(outDir, file), "utf8")).toBe("keep");
			expect(readdirSync(outDir)).toEqual([file]);
		},
	);

	it.each([
		["flat", "IMPORT.md"],
		["flat", "bundle-manifest.json"],
		["per-spec", "app@1.0.0.tgz"],
	] as const)("preserves the prepared %s skip for %s", async (layout, file) => {
		const { options, resolution, storage, outDir } = await preparedFlat();
		writeFileSync(join(outDir, file), "keep");
		const skipExisting = new Set([file]);
		const prepared = prepareResolved(resolution, { ...options, layout, skipExisting });
		skipExisting.clear();
		const written = await Effect.runPromise(prepared.write.pipe(Effect.provide(storage)));
		expect(written).not.toContain(join(outDir, file));
		expect(readFileSync(join(outDir, file), "utf8")).toBe("keep");
		const includesManifest = written.includes(join(outDir, "bundle-manifest.json"));
		expect(includesManifest).toBe(file === "IMPORT.md");
		expect(written.length === 0).toBe(file !== "IMPORT.md");
	});

	it("rejects a flat payload skip before publishing a prepared resolution", async () => {
		const { options, resolution, outDir } = await preparedFlat();
		const file = "app@1.0.0.tgz";
		writeFileSync(join(outDir, file), "keep");
		expect(() =>
			prepareResolved(resolution, { ...options, skipExisting: new Set([file]) }),
		).toThrow(OutputError);
		expect(readFileSync(join(outDir, file), "utf8")).toBe("keep");
		expect(readdirSync(outDir)).toEqual([file]);
	});

	it.each(["dir", "flat"] as const)(
		"skips all %s entries when the manifest is kept",
		async (layout) => {
			const options: BundleContext = {
				...defaultBundleOptions,
				ecosystems: fakeEcosystems,
				layout,
				outDir: join(workDir, "out"),
				toolVersion: "test",
				concurrency: 4,
				skipExisting: new Set(["bundle-manifest.json"]),
			};
			const result = await runBundle(["app@1.0.0"], options);

			expect.soft(result.dryRun).toBe(false);
			expect.soft(result.downloadedBytes).toBe(0);
			expect.soft(result.artifacts).toEqual([]);
			expect.soft(outputEntries(result.resolution, options)).toEqual([]);
			expect.soft(existsSync(options.outDir)).toBe(false);
		},
	);

	it("refuses to overwrite an artifact it already wrote", async () => {
		await runBundle(["app@1.0.0"]);
		await expect(runBundle(["app@1.0.0"])).rejects.toThrow(OutputError);
	});

	it("proceeds with --force", async () => {
		await runBundle(["app@1.0.0"]);
		const result = await runBundle(["app@1.0.0"], { force: true });
		expect(result.artifacts).toHaveLength(1);
	});

	// An output directory accumulating bundles is the normal way to use this.
	// Guarding on "the directory has entries" made --out single-use, and made
	// the default of "." unusable in any directory that was not empty.
	it("adds a new bundle to a directory that already holds a different one", async () => {
		await runBundle(["app@1.0.0"]);
		const result = await runBundle(["other@1.0.0"]);
		expect(result.artifacts).toHaveLength(1);

		const written = readdirSync(join(workDir, "out")).toSorted();
		expect(written).toEqual(["app@1.0.0.tgz", "other@1.0.0.tgz"]);
	});

	it("names the colliding files, not the directory contents", async () => {
		await runBundle(["app@1.0.0"]);
		await expect(runBundle(["app@1.0.0", "other@1.0.0"])).rejects.toThrow(/app@1\.0\.0\.tgz/);
	});

	// What `--force prompt` produces when the answer is "keep the existing one":
	// that artifact is never built, and the rest of the run proceeds.
	it("leaves a skipped output alone and still writes the others", async () => {
		const first = await runBundle(["app@1.0.0"]);
		const kept = defined(first.artifacts[0]).path;
		// Overwrite it with something recognisable, so "untouched" is verifiable
		// rather than merely "a file of the same size is still there".
		writeFileSync(kept, "not a tarball");

		const result = await runBundle(["app@1.0.0", "other@1.0.0"], {
			skipExisting: new Set(["app@1.0.0.tgz"]),
		});

		expect(result.artifacts.map((a) => a.path.split(/[/\\]/).pop())).toEqual([
			"other@1.0.0.tgz",
		]);
		expect(readFileSync(kept, "utf8")).toBe("not a tarball");
	});
});

describe("bundle — projected destinations", () => {
	const wheels: Catalog = {
		demo: { "1.0.0": { filename: "same.whl", content: "one" } },
		other: { "1.0.0": { filename: "same.whl", content: "second" } },
	};
	const specs = ["demo@1.0.0", "other@1.0.0"];
	class Wheels extends FakeEcosystem {
		override treePath(name: string, dist: PackageDist) {
			return ["simple", name, dist.filename].join("/");
		}
		override flatFileName(_name: string, _version: string, dist: PackageDist) {
			return dist.filename;
		}
	}
	const ecosystems = makeEcosystems(new Wheels("fake"));

	it.each(["dir", "flat", "single", "per-spec"] as const)(
		"matches the v2 manifest for a multi-file package in %s",
		async (layout) => {
			const options = {
				...defaultBundleOptions,
				layout,
				ecosystems,
				outDir: join(workDir, "out"),
				platformThreshold: 0,
				verifyIntegrity: false,
			};
			const result = await runBundle(
				["demo@1.0.0"],
				options,
				{},
				{
					demo: {
						"1.0.0": {
							files: [
								{ filename: "demo-cp312.whl", content: "one" },
								{ filename: "demo-cp313.whl", content: "second" },
							],
						},
					},
				},
			);
			const file = "bundle-manifest.json";
			const text =
				layout === "dir" || layout === "flat"
					? readFileSync(join(options.outDir, file), "utf8")
					: new TextDecoder().decode(
							defined(
								(await readTar(defined(result.artifacts[0]).path)).find(
									(entry) => entry.path === file,
								),
							).bytes,
						);
			const expected = buildManifest({
				resolution: result.resolution,
				included: result.resolution.packages,
				options,
				registries: new Map([["fake", "https://fake.registry.test/"]]),
				toolVersion: "test",
				sizes: defined(result.sizes),
				createdAt: new Date(JSON.parse(text).createdAt),
			});
			expect(text).toBe(serializeManifest(expected));
			expect(expected.totals).toEqual({ packages: 1, bytes: 9 });
		},
	);

	it.each([
		{ layout: "dir", dryRun: true },
		{ layout: "flat", skipExisting: new Set(["bundle-manifest.json"]) },
		{ layout: "single", skipExisting: new Set(["bundle.tgz"]) },
		{ layout: "per-spec", skipExisting: new Set(["demo@1.0.0.tgz"]) },
	] as const)(
		"makes no probe or staging tree for a dry or kept $layout bundle",
		async (options) => {
			const { service, log } = makeFakeRegistry({
				demo: { "1.0.0": { files: [{ filename: "Kit.whl" }, { filename: "kit.whl" }] } },
			});
			const result = await Effect.runPromise(
				bundleWithRegistries(
					["demo@1.0.0"],
					{ ...options, ecosystems },
					layerServing(service),
				),
			);
			expect(result.artifacts).toEqual([]);
			expect(log.downloads).toEqual([]);
			expect(tempRequests).toBe(0);
			expect(existsSync(join(workDir, "out"))).toBe(false);
		},
	);

	it("keeps PyPI payloads with identical basenames in separate projects", async () => {
		const result = await runBundle(specs, { layout: "dir", ecosystems }, {}, wheels);
		const dir = join(workDir, "out");
		expect(readFileSync(join(dir, "simple/demo/same.whl"), "utf8")).toBe("one");
		expect(readFileSync(join(dir, "simple/other/same.whl"), "utf8")).toBe("second");
		expect(result.artifacts[0]).toMatchObject({ packageCount: 2, bytes: 9 });
	});

	it("leaves flat collisions to the write when resolving a dry run", async () => {
		const result = await runBundle(
			specs,
			{ layout: "flat", ecosystems, dryRun: true },
			{},
			wheels,
		);
		expect(result.artifacts).toEqual([]);
		expect(tempRequests).toBe(0);
	});

	it("refuses the same wheels in flat output before downloads", async () => {
		const { service, log } = makeFakeRegistry(wheels);
		await expect(
			Effect.runPromise(
				bundleWithRegistries(
					specs,
					{ layout: "flat", ecosystems, force: true },
					layerServing(service),
				),
			),
		).rejects.toThrow("same.whl");
		expect(log.downloads).toEqual([]);
		expect(existsSync(join(workDir, "out"))).toBe(false);
	});

	it("stages different bytes separately when independent archives use one path", async () => {
		class SharedPath extends Wheels {
			override treePath() {
				return "same.whl";
			}
		}
		const options = { ecosystems: makeEcosystems(new SharedPath("fake")) };
		const result = await runBundle(specs, options, {}, wheels);
		const archives = await Promise.all(result.artifacts.map(({ path }) => readTar(path)));
		const contents = archives.map((entries) =>
			new TextDecoder().decode(
				defined(entries.find((entry) => entry.path === "same.whl")).bytes,
			),
		);
		expect(contents).toEqual(["one", "second"]);
		await expect(
			runBundle(specs, { ...options, layout: "single" }, {}, wheels),
		).rejects.toThrow("conflicting destinations");
	});

	it.each([
		"simple/other/same.whl",
		"simple/other",
		"IMPORT.md",
		"bundle-manifest.json",
		"simple/../outside",
	])("checks index path %s across all archives before writing the first", async (path) => {
		class Indexed extends Wheels {
			override indexFiles() {
				return [{ path, contents: "index" }];
			}
		}
		const { service, log } = makeFakeRegistry(wheels);
		await expect(
			Effect.runPromise(
				bundleWithRegistries(
					specs,
					{
						ecosystems: makeEcosystems(new Indexed("fake")),
					},
					layerServing(service),
				),
			),
		).rejects.toThrow(OutputError);
		expect(log.downloads).toEqual([]);
		expect(existsSync(join(workDir, "out"))).toBe(false);
	});

	it.each([
		["file", ""],
		["file", "child"],
		["broken", ""],
		["broken", "/"],
		["broken", "child"],
	])("rejects a %s root before staging or downloading into %s", async (kind, child) => {
		const out = join(workDir, "out");
		if (kind === "file") writeFileSync(out, "keep");
		else symlinkSync(join(workDir, "absent"), out, "junction");
		const { service, log } = makeFakeRegistry(wheels);
		await expect(
			Effect.runPromise(
				bundleWithRegistries(
					specs,
					{
						outDir: join(out, child),
						layout: "dir",
						ecosystems,
						force: true,
					},
					layerServing(service),
				),
			),
		).rejects.toThrow(OutputError);
		expect(log.downloads).toEqual([]);
		expect(tempRequests).toBe(0);
		expect(existsSync(join(workDir, "absent"))).toBe(false);
	});

	it("refuses a directory link under the output even with force", async () => {
		const out = join(workDir, "out");
		const outside = join(workDir, "outside");
		mkdirSync(out);
		mkdirSync(outside);
		symlinkSync(outside, join(out, "simple"), "junction");
		await expect(
			runBundle(specs, { layout: "dir", ecosystems, force: true }, {}, wheels),
		).rejects.toThrow(OutputError);
		expect(readdirSync(outside)).toEqual([]);
		expect(readdirSync(out)).toEqual(["simple"]);
	});

	it.each(["../outside", "dir/name", "C:escape", "\\\\server\\name"])(
		"refuses unsafe archive base %s",
		async (archiveName) => {
			await expect(
				runBundle(specs, { layout: "single", archiveName }, {}, wheels),
			).rejects.toThrow(OutputError);
			expect(existsSync(join(workDir, "out"))).toBe(false);
		},
	);

	it("uses the checked placement for both the download and the manifest", async () => {
		let calls = 0;
		class Changing extends Wheels {
			override treePath() {
				return ++calls === 1 ? "wheel.whl" : "../changed";
			}
		}
		await runBundle(
			["demo@1.0.0"],
			{ layout: "dir", ecosystems: makeEcosystems(new Changing("fake")) },
			{},
			wheels,
		);
		const dir = join(workDir, "out");
		expect(calls).toBe(1);
		expect(readFileSync(join(dir, "wheel.whl"), "utf8")).toBe("one");
		expect(JSON.parse(readFileSync(join(dir, "bundle-manifest.json"), "utf8"))).toMatchObject({
			packages: [{ files: [{ path: "wheel.whl", bytes: 3 }] }],
		});
	});
});

describe("bundle — dry run", () => {
	it("resolves without downloading or writing anything", async () => {
		const result = await runBundle(["app@1.0.0"], { dryRun: true });
		expect(result.dryRun).toBe(true);
		expect(result.artifacts).toEqual([]);
		expect(result.downloadedBytes).toBe(0);
		expect(result.resolution.packages).toHaveLength(3);
		expect(() => readdirSync(join(workDir, "out"))).toThrow("ENOENT");
	});
});

describe("bundle — an unreachable registry", () => {
	// The failure that used to be an indefinite hang.
	it("fails fast at preflight", async () => {
		await expect(runBundle(["app@1.0.0"], {}, { preflightFails: true })).rejects.toThrow(
			/Cannot reach registry/,
		);
	});
});
