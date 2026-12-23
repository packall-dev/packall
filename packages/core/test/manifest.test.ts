import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import { makeEcosystems, parseSpec as parseRouted } from "../src/ecosystem/ecosystems.js";
import { HashEncoding } from "../src/enums/hash-encoding.js";
import { Layout } from "../src/enums/layout.js";
import { OutputError } from "../src/errors.js";
import { buildManifest, MANIFEST_VERSION, packageFiles } from "../src/manifest.js";
import { defaultBundleOptions } from "../src/options.js";
import type { BundleOptions } from "../src/options.js";
import type { PackageDist } from "../src/registry.js";
import type { Resolution, ResolvedPackage, RootResolution } from "../src/resolve.js";
import { keyOf } from "../src/resolve.js";
import { FakeEcosystem } from "./fake-ecosystem.js";

const ecosystems = makeEcosystems(
	new FakeEcosystem("fake", { environments: ["current", "legacy", "older"] }),
	[new FakeEcosystem("shelved")],
);

const FAKE = "https://fake.registry.test/";
const SHELVED = "https://shelved.registry.test/";

const options = (overrides: Partial<BundleOptions> = {}): BundleOptions => ({
	...defaultBundleOptions,
	layout: Layout.Dir,
	outDir: "out",
	ecosystems,
	...overrides,
});

/** A root of `raw` at 1.0.0 whose closure is `closure`, bundled for `environments`. */
const root = (
	raw: string,
	closure: ReadonlyArray<ResolvedPackage> = [],
	environments?: ReadonlyArray<string>,
): RootResolution => {
	const spec = Result.getOrThrow(parseRouted(raw, ecosystems));
	return {
		spec,
		ecosystem: spec.ecosystem ?? "fake",
		versions: ["1.0.0"],
		closures: new Map(),
		closure: closure.map(keyOf),
		...(environments === undefined ? {} : { environments }),
	};
};

const dist = (filename: string, registry = FAKE): PackageDist => ({
	tarball: `${registry}files/${filename}`,
	filename,
	hashes: [
		{ algorithm: "sha256", digest: filename.length.toString(16), encoding: HashEncoding.Hex },
	],
});

/** `name@1.0.0` of `ecosystem`, answered for by `registry`, with a file for each of `filenames`. */
const pkg = (
	ecosystem: string,
	name: string,
	registry: string,
	filenames: ReadonlyArray<string> = [`${name}-1.0.0.tgz`],
): ResolvedPackage => {
	const [first = `${name}-1.0.0.tgz`, ...rest] = filenames;
	return {
		ecosystem,
		name,
		version: "1.0.0",
		manifest: {
			name,
			version: "1.0.0",
			edges: [],
			metadata: {},
			dists: [dist(first, registry), ...rest.map((each) => dist(each, registry))],
		},
		registry,
		reasons: [{ _tag: "Root", spec: `${name}@1.0.0` }],
	};
};

const manifestOf = (input: {
	readonly roots: ReadonlyArray<RootResolution>;
	readonly packages?: ReadonlyArray<ResolvedPackage>;
	readonly registries?: ReadonlyMap<string, string>;
	readonly sizes?: ReadonlyMap<string, ReadonlyArray<number>>;
	readonly options?: Partial<BundleOptions>;
}) => {
	const packages = input.packages ?? [];
	const resolution: Resolution = { roots: input.roots, packages, warnings: [] };
	return buildManifest({
		resolution,
		included: packages,
		options: options(input.options),
		registries: input.registries ?? new Map([["fake", FAKE]]),
		toolVersion: "test",
		sizes: input.sizes ?? new Map(),
	});
};

const adapter = (id: string, fields: Readonly<Record<string, unknown>>) =>
	Object.assign(new FakeEcosystem(id), { manifestOptions: () => fields });

describe("buildManifest — manifest options", () => {
	it("records the requests and reasons before an adapter clears them", () => {
		const app = pkg("fake", "app", FAKE);
		const roots = [root("app", [app])];
		const reasons = [...app.reasons];
		const rules = makeEcosystems(
			Object.assign(new FakeEcosystem("fake"), {
				manifestOptions() {
					roots.length = 0;
					reasons.length = 0;
					return {};
				},
			}),
		);
		const manifest = manifestOf({
			roots,
			packages: [{ ...app, reasons }],
			options: { ecosystems: rules },
		});
		expect(manifest.tool).toEqual({ name: "packall", version: "test" });
		expect(manifest.requested).toEqual(["app@latest"]);
		expect(manifest.roots).toEqual([
			{ spec: "app@latest", versions: ["1.0.0"], packageCount: 1 },
		]);
		expect(manifest.packages[0]?.reasons).toEqual(["root:app@1.0.0"]);
	});

	it("keeps the producer, layout and file order when manifestOptions changes the inputs", () => {
		let layout: Layout = Layout.Dir;
		const dists: [PackageDist, PackageDist] = [dist("a.tgz"), dist("b.tgz")];
		const rules = makeEcosystems(
			Object.assign(new FakeEcosystem("fake"), {
				manifestOptions() {
					layout = Layout.Flat;
					dists.reverse();
					return {};
				},
			}),
		);
		const app = pkg("fake", "app", FAKE);
		const packages = [{ ...app, manifest: { ...app.manifest, dists } }];
		const manifest = buildManifest({
			resolution: { roots: [root("app", packages)], packages, warnings: [] },
			included: packages,
			options: {
				...options({ ecosystems: rules }),
				get layout() {
					return layout;
				},
			},
			registries: new Map([["fake", FAKE]]),
			sizes: new Map([[keyOf(app), [1, 2]]]),
			get toolName() {
				return layout === Layout.Dir ? "mirror" : "later";
			},
			toolVersion: "1.2.3",
		});
		expect(manifest.tool).toEqual({ name: "mirror", version: "1.2.3" });
		expect(layout).toBe(Layout.Flat);
		expect(manifest.options.layout).toBe(Layout.Dir);
		expect(manifest.packages[0]?.files).toMatchObject([
			{ path: "app/a.tgz", bytes: 1 },
			{ path: "app/b.tgz", bytes: 2 },
		]);
	});

	it.each([
		"layout",
		"platformThreshold",
		"allVersions",
		"includePrerelease",
		"integrityVerified",
	])("rejects the reserved key %s even on the default adapter with no roots", (key) => {
		const rules = makeEcosystems(adapter("fake", { [key]: false }));
		expect(() => manifestOf({ roots: [], options: { ecosystems: rules } })).toThrow(
			OutputError,
		);
	});

	it("rejects an adapter serializer that would replace the options block", () => {
		const rules = makeEcosystems(adapter("fake", { toJSON: () => ({ layout: "flat" }) }));
		expect(() => manifestOf({ roots: [root("app")], options: { ecosystems: rules } })).toThrow(
			OutputError,
		);
	});

	it("accepts equivalent shared values regardless of object key order", () => {
		const targets = [{ os: "linux", cpu: "x64" }];
		const rules = makeEcosystems(adapter("fake", { targets, platforms: "all" }), [
			adapter("shelved", { platforms: "all", targets: [{ cpu: "x64", os: "linux" }] }),
		]);
		const manifest = manifestOf({
			roots: [root("app"), root("shelved:lib")],
			options: { ecosystems: rules },
		});
		expect(manifest.options).toMatchObject({ layout: Layout.Dir, targets, platforms: "all" });
	});

	it.each([false, true])("rejects a different array order (reversed: %s)", (reverse) => {
		const first = adapter("fake", { shared: { names: ["one", "two"] } });
		const second = adapter("shelved", { shared: { names: ["two", "one"] } });
		const roots = [root("app"), root("shelved:lib")];
		expect(() =>
			manifestOf({
				roots: reverse ? roots.toReversed() : roots,
				options: { ecosystems: makeEcosystems(first, [second]) },
			}),
		).toThrow(OutputError);
	});
});

describe("buildManifest — environments", () => {
	it("records the environments each root is bundled for", () => {
		const manifest = manifestOf({
			roots: [root("app@1.0.0", [], ["legacy"]), root("other@1.0.0")],
		});

		expect(manifest.roots.map((each) => each.environments)).toEqual([["legacy"], undefined]);
	});

	it.each([
		[
			[["legacy"], ["current"]],
			["current", "legacy"],
		],
		[[["older"]], ["older"]],
		[
			[["legacy"], undefined],
			["current", "legacy", "older"],
		],
	] as const)(
		"hands an ecosystem the environments its roots %j are bundled for, in its order: %j",
		(bundledFor, expected) => {
			const manifest = manifestOf({
				roots: bundledFor.map((environments, index) =>
					root(`app${index}@1.0.0`, [], environments),
				),
			});

			expect(manifest.options["fakeEnvironments"]).toEqual(expected);
		},
	);

	it("hands the default ecosystem every environment it has in a run with no roots", () => {
		expect(manifestOf({ roots: [] }).options["fakeEnvironments"]).toEqual([
			"current",
			"legacy",
			"older",
		]);
	});
});

describe("buildManifest — version 2", () => {
	it("writes one entry for each package, with each of its files in order", () => {
		const kit = pkg("fake", "kit", FAKE, ["kit-1.0.0-a.tgz", "kit-1.0.0-b.tgz"]);
		const manifest = manifestOf({
			roots: [root("kit@1.0.0", [kit])],
			packages: [kit],
			sizes: new Map([[keyOf(kit), [5, 7]]]),
		});

		expect.soft(manifest.manifestVersion).toBe(MANIFEST_VERSION);
		expect.soft(MANIFEST_VERSION).toBe(2);
		expect.soft(manifest.registries).toStrictEqual({ fake: { url: FAKE } });
		expect.soft(manifest.packages).toStrictEqual([
			{
				ecosystem: "fake",
				name: "kit",
				version: "1.0.0",
				reasons: ["root:kit@1.0.0"],
				files: [
					{
						filename: "kit-1.0.0-a.tgz",
						path: "kit/kit-1.0.0-a.tgz",
						url: `${FAKE}files/kit-1.0.0-a.tgz`,
						fakeChecksums: ["sha256:f"],
						bytes: 5,
					},
					{
						filename: "kit-1.0.0-b.tgz",
						path: "kit/kit-1.0.0-b.tgz",
						url: `${FAKE}files/kit-1.0.0-b.tgz`,
						fakeChecksums: ["sha256:f"],
						bytes: 7,
					},
				],
			},
		]);
		expect.soft(manifest.totals).toStrictEqual({ packages: 1, bytes: 12 });
		expect.soft(manifest.roots[0]?.packageCount).toBe(1);
	});

	it("keys registries by ecosystem in root order, and nests each ecosystem's paths", () => {
		const app = pkg("fake", "app", FAKE);
		const shelvedApp = pkg("shelved", "app", SHELVED);
		const manifest = manifestOf({
			roots: [root("shelved:app@1.0.0", [shelvedApp]), root("app@1.0.0", [app])],
			packages: [shelvedApp, app],
			registries: new Map([
				["shelved", SHELVED],
				["fake", FAKE],
			]),
		});

		expect.soft(Object.entries(manifest.registries)).toStrictEqual([
			["shelved", { url: SHELVED }],
			["fake", { url: FAKE }],
		]);
		expect
			.soft(
				manifest.packages.map((entry) => [
					entry.ecosystem,
					entry.registry,
					entry.files.map((file) => file.path),
				]),
			)
			.toStrictEqual([
				["shelved", undefined, ["shelved/app/app-1.0.0.tgz"]],
				["fake", undefined, ["fake/app/app-1.0.0.tgz"]],
			]);
		expect.soft(manifest.requested).toStrictEqual(["shelved:app@1.0.0", "app@1.0.0"]);
	});

	it("names the registry that answered for a package only where it is not its ecosystem's", () => {
		const fallback = "https://fallback.registry.test/";
		const local = pkg("fake", "local", FAKE);
		const elsewhere = pkg("fake", "elsewhere", fallback);
		const manifest = manifestOf({
			roots: [root("local@1.0.0", [local]), root("elsewhere@1.0.0", [elsewhere])],
			packages: [local, elsewhere],
		});

		expect(
			manifest.packages.map((entry) => [entry.name, "registry" in entry, entry.registry]),
		).toStrictEqual([
			["local", false, undefined],
			["elsewhere", true, fallback],
		]);
	});

	it("writes no user name or password into a registry or file URL", () => {
		const secret = "https://user:secret@private.registry.test/";
		const app = pkg("fake", "app", secret);
		const manifest = manifestOf({
			roots: [root("app@1.0.0", [app])],
			packages: [app],
			registries: new Map([["fake", "https://token@mirror.registry.test/"]]),
		});

		expect.soft(manifest.registries).toStrictEqual({
			fake: { url: "https://mirror.registry.test/" },
		});
		expect.soft(manifest.packages[0]?.registry).toBe("https://private.registry.test/");
		expect
			.soft(manifest.packages[0]?.files[0]?.url)
			.toBe("https://private.registry.test/files/app-1.0.0.tgz");
	});

	it("writes <redacted> for a registry or file URL that does not parse", () => {
		const unparsed = "https://user:secret@[private.registry.test/";
		const app = pkg("fake", "app", unparsed);
		const manifest = manifestOf({ roots: [root("app@1.0.0", [app])], packages: [app] });

		expect.soft(manifest.packages[0]?.registry).toBe("<redacted>");
		expect.soft(manifest.packages[0]?.files[0]?.url).toBe("<redacted>");
		expect.soft(JSON.stringify(manifest)).not.toContain("secret");
	});

	it("compares the raw URLs to decide whether a package names its registry", () => {
		const secret = "https://user:secret@private.registry.test/";
		const app = pkg("fake", "app", secret);
		const manifest = manifestOf({
			roots: [root("app@1.0.0", [app])],
			packages: [app],
			registries: new Map([["fake", "https://private.registry.test/"]]),
		});

		expect(manifest.packages[0]?.registry).toBe("https://private.registry.test/");
	});

	it.each([
		[undefined, { mb: 250, source: "default" }],
		[250, { mb: 250, source: "explicit" }],
		[0, { mb: 0, source: "explicit" }],
	])("records a platformThreshold option of %s as %j", (platformThreshold, expected) => {
		const manifest = manifestOf({ roots: [], options: { platformThreshold } });

		expect(manifest.options.platformThreshold).toStrictEqual(expected);
	});
});

describe("packageFiles", () => {
	const app = pkg("fake", "app", FAKE);
	const shelvedApp = pkg("shelved", "app", SHELVED);
	const resolution: Resolution = {
		roots: [root("app@1.0.0", [app]), root("shelved:app@1.0.0", [shelvedApp])],
		packages: [app, shelvedApp],
		warnings: [],
	};

	it.each([
		[Layout.Dir, ["fake/app/app-1.0.0.tgz", "shelved/app/app-1.0.0.tgz"]],
		[Layout.Single, ["fake/app/app-1.0.0.tgz", "shelved/app/app-1.0.0.tgz"]],
		[Layout.Flat, ["fake/app@1.0.0.tgz", "shelved/app@1.0.0.tgz"]],
		[Layout.PerSpec, ["app/app-1.0.0.tgz", "app/app-1.0.0.tgz"]],
	])("places a mixed run's files where its %s bundle does", (layout, paths) => {
		const files = packageFiles(resolution, options({ layout }));

		expect([...files.values()].flat().map((file) => file.path)).toStrictEqual(paths);
	});

	it("matches the manifest's files, with bytes once the run has them", () => {
		const sizes = new Map([
			[keyOf(app), [3]],
			[keyOf(shelvedApp), [4]],
		]);
		const manifest = buildManifest({
			resolution,
			included: resolution.packages,
			options: options(),
			registries: new Map([["fake", FAKE]]),
			toolVersion: "test",
			sizes,
		});

		expect
			.soft([...packageFiles(resolution, options(), sizes).values()])
			.toStrictEqual(manifest.packages.map((entry) => entry.files));
		expect
			.soft(
				[...packageFiles(resolution, options()).values()].flat().map((file) => file.bytes),
			)
			.toStrictEqual([undefined, undefined]);
	});

	it("keeps the engine's file fields when an ecosystem's manifestEntry writes the same keys", () => {
		class Clashing extends FakeEcosystem {
			override manifestEntry(file: PackageDist): Readonly<Record<string, unknown>> {
				return {
					filename: 1,
					path: "elsewhere",
					url: "mirror",
					bytes: 0,
					...super.manifestEntry(file),
				};
			}
		}
		const clashing = makeEcosystems(new Clashing("fake"), [new FakeEcosystem("shelved")]);

		const files = packageFiles(
			resolution,
			options({ ecosystems: clashing }),
			new Map([[keyOf(app), [3]]]),
		);

		expect(files.get(keyOf(app))).toStrictEqual([
			{
				filename: "app-1.0.0.tgz",
				path: "fake/app/app-1.0.0.tgz",
				url: `${FAKE}files/app-1.0.0.tgz`,
				fakeChecksums: ["sha256:d"],
				bytes: 3,
			},
		]);
	});
});
