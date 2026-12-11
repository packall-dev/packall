/**
 * An in-memory `Registry` for tests.
 *
 * The point of putting the registry behind a service was to make this possible:
 * every part of the engine — range resolution, the dependency walk, platform
 * filtering, integrity checking, archiving — can be exercised end to end with
 * no network, no fixtures on disk, and no flakiness.
 *
 * It also models the failure modes that matter: 404s, unreachable hosts, and
 * hosts that fail a few times before succeeding.
 */
import { createHash } from "node:crypto";

import * as Arr from "effect/Array";
import type { NonEmptyReadonlyArray } from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { HashEncoding } from "../src/enums/hash-encoding.js";
import type { BundlerError } from "../src/errors.js";
import {
	AuthenticationError,
	PackageNotFoundError,
	RegistryUnreachableError,
} from "../src/errors.js";
import type {
	BuildRequirements,
	DistHash,
	Edge,
	FileMetadata,
	PackageDist,
	PackageManifest,
	Packument,
} from "../src/registry.js";
import type { Registry } from "../src/registry.js";
import { Registries } from "../src/registry.js";
import type { FakeMetadata } from "./fake-ecosystem.js";

/** One file of a version that publishes several. */
type FileSpec = {
	readonly filename: string;
	/** Payload. Defaults to a deterministic string derived from name@version and the file name. */
	readonly content?: string | undefined;
	/** Publish with a deliberately wrong checksum, to test verification. */
	readonly corruptIntegrity?: boolean | undefined;
	/** Publish with no checksum at all. */
	readonly noIntegrity?: boolean | undefined;
	/**
	 * Under `perFile`, why this file cannot say what the version depends on.
	 * Absent means it answers with the version's edges.
	 */
	readonly unreadable?: string | undefined;
	/** Under `perFile`, the edges labelled `prod` this file declares, in place of the version's. */
	readonly dependencies?: Record<string, string> | undefined;
};

/**
 * Shorthand for declaring a package version in a test. Each dependency block
 * becomes edges with its own label, and only an `optional` edge may fail.
 */
type VersionSpec = {
	/** Edges labelled `prod`. */
	readonly dependencies?: Record<string, string>;
	/** Edges labelled `optional`. */
	readonly optionalDependencies?: Record<string, string>;
	/** Edges labelled `peer`. */
	readonly peerDependencies?: Record<string, string>;
	/** The platforms the version is published for: `linux-x64`. Absent means every one. */
	readonly platforms?: ReadonlyArray<string>;
	/** The environments the version installs in. Absent means every one. */
	readonly environments?: ReadonlyArray<string>;
	/** The environments the version installs in and does not suit, which a fake ecosystem leaves out. */
	readonly unsuited?: ReadonlyArray<string>;
	readonly deprecated?: string;
	/** The file name the registry serves the tarball under. Defaults to `<bare>-<version>.tgz`. */
	readonly filename?: string;
	/** The URL each file is listed at. Defaults to the registry, the name and the file name. */
	readonly tarball?: string;
	/** Tarball payload. Defaults to a deterministic string derived from name@version. */
	readonly content?: string;
	/** Publish with a deliberately wrong checksum, to test verification. */
	readonly corruptIntegrity?: boolean;
	/** The tarball's length, as the packument gives it. */
	readonly size?: number;
	/** What the packument says the tarball unpacks to, which a fake ecosystem takes as its size bound. */
	readonly unpackedSize?: number;
	/** Publish with no checksum at all. */
	readonly noIntegrity?: boolean;
	/**
	 * Publish the edges per file, as PyPI does: the packument lists none, and
	 * `metadata` answers with them for each file not marked `unreadable`.
	 */
	readonly perFile?: boolean;
	/**
	 * The files the version publishes, in the order its manifest lists them.
	 * With these, `filename`, `content` and the two checksum switches above
	 * are not read. Absent means the one file those describe.
	 */
	readonly files?: NonEmptyReadonlyArray<FileSpec>;
};

/** A whole fake registry: package name -> version -> spec. */
export type Catalog = Record<string, Record<string, VersionSpec>>;

export type FakeRegistryOptions = {
	/** Explicit dist-tags. Defaults to `latest` = highest version by string sort. */
	readonly distTags?: Record<string, Record<string, string>>;
	/** Package names that should behave as if the host were unreachable. */
	readonly unreachable?: ReadonlyArray<string>;
	/**
	 * Package names the first registry does not know the first `n` times it is
	 * asked, and answers for after that.
	 */
	readonly absentTimes?: Record<string, number>;
	/** Package names the first registry rejects with a 401. */
	readonly unauthorized?: ReadonlyArray<string>;
	/**
	 * Package names that fail `n` times before succeeding, for exercising retry.
	 * The counter is shared across the whole registry instance.
	 */
	readonly failTimes?: Record<string, number>;
	/** File names whose `metadata` fails `n` times, as an unreachable host, before answering. */
	readonly metadataFailTimes?: Record<string, number>;
	readonly registryUrl?: string;
	/**
	 * More registries, by URL, each with its own catalog. Every package's
	 * candidates are `registryUrl` and then these, in the order written.
	 */
	readonly mirrors?: Record<string, Catalog>;
	/** Make `preflight` fail, as it would with no network. */
	readonly preflightFails?: boolean;
	/**
	 * Runs before every download returns its bytes, so a test can hold a run
	 * inside the download phase until it interrupts it.
	 */
	readonly downloadGate?: Effect.Effect<void>;
	/**
	 * What the registry answers when asked a file's size, by file name. A
	 * file not named answers that it does not know. Absent, the registry
	 * cannot be asked.
	 */
	readonly probedSizes?: Record<string, number>;
	/** File names whose size the registry fails to give, as an unreachable host. */
	readonly probeFails?: ReadonlyArray<string>;
	/**
	 * What the registry reads of what building a file needs, by file name, or
	 * `"unreachable"` where asking fails. A file not named has no
	 * requirements. Absent, the registry cannot be asked.
	 */
	readonly buildRequirements?: Record<string, BuildRequirements | "unreachable">;
};

/** Records what the registry was asked for, so tests can assert on caching. */
export type CallLog = {
	readonly packuments: Array<string>;
	readonly downloads: Array<string>;
	/** Each packument request as `<registry> <name>`. */
	readonly asked: Array<string>;
	/** Each download as `<registry> <name>@<version>`. */
	readonly served: Array<string>;
	/** Each metadata request, by the file's name. */
	readonly metadata: Array<string>;
	/** Each size the registry was asked, by the file's name. */
	readonly probed: Array<string>;
};

const tarballContent = (name: string, version: string): string => `fake-tarball:${name}@${version}`;

/** The files a version publishes, each with its payload filled in. */
const filesOf = (
	name: string,
	version: string,
	spec: VersionSpec,
): NonEmptyReadonlyArray<FileSpec & { readonly content: string }> =>
	spec.files === undefined
		? [
				{
					filename: spec.filename ?? `${bare(name)}-${version}.tgz`,
					content: spec.content ?? tarballContent(name, version),
					corruptIntegrity: spec.corruptIntegrity,
					noIntegrity: spec.noIntegrity,
				},
			]
		: Arr.map(spec.files, (file) => ({
				...file,
				content: file.content ?? `${tarballContent(name, version)}/${file.filename}`,
			}));

const hashFor = (content: string): DistHash => ({
	algorithm: "sha512",
	digest: createHash("sha512").update(content).digest("base64"),
	encoding: HashEncoding.Base64,
});

/** Builds the service plus its call log. */
export const makeFakeRegistry = (
	catalog: Catalog,
	options: FakeRegistryOptions = {},
): { readonly service: Registry.Service; readonly log: CallLog } => {
	const registryUrl = options.registryUrl ?? "https://fake.registry.test/";
	const catalogs: Record<string, Catalog> = { [registryUrl]: catalog, ...options.mirrors };
	const log: CallLog = {
		packuments: [],
		downloads: [],
		asked: [],
		served: [],
		metadata: [],
		probed: [],
	};
	const remainingFailures = new Map<string, number>(Object.entries(options.failTimes ?? {}));
	const remainingAbsences = new Map<string, number>(Object.entries(options.absentTimes ?? {}));
	const remainingMetadataFailures = new Map<string, number>(
		Object.entries(options.metadataFailTimes ?? {}),
	);

	/** Whether the first registry is still to answer that it does not know `name`. */
	const isAbsent = (name: string, registry: string): boolean => {
		const absences = registry === registryUrl ? (remainingAbsences.get(name) ?? 0) : 0;
		if (absences > 0) remainingAbsences.set(name, absences - 1);
		return absences > 0;
	};

	/** What `registry` publishes under `name`, if it knows the name at this point. */
	const versionsOf = (name: string, registry: string): Record<string, VersionSpec> | undefined =>
		isAbsent(name, registry) ? undefined : catalogs[registry]?.[name];

	const buildPackument = (
		name: string,
		registry: string,
		versions: Record<string, VersionSpec> | undefined,
	): Packument | null => {
		if (versions === undefined) return null;

		const manifests: Record<string, PackageManifest<undefined, FakeMetadata>> = {};
		for (const [version, spec] of Object.entries(versions)) {
			manifests[version] = {
				name,
				version,
				edges: spec.perFile === true ? [] : edgesOf(spec),
				metadata: {
					platforms: spec.platforms,
					environments: spec.environments,
					unsuited: spec.unsuited,
				},
				deprecated: spec.deprecated,
				dists: Arr.map(filesOf(name, version, spec), (file) => ({
					tarball: spec.tarball ?? `${registry}${name}/${file.filename}`,
					filename: file.filename,
					...(spec.size === undefined ? {} : { size: spec.size }),
					...(spec.unpackedSize === undefined ? {} : { unpackedSize: spec.unpackedSize }),
					hashes:
						file.noIntegrity === true
							? []
							: file.corruptIntegrity === true
								? [hashFor(`${file.content}-tampered`)]
								: [hashFor(file.content)],
				})),
			};
		}

		const explicit = options.distTags?.[name];
		const distTags = explicit ?? { latest: highest(Object.keys(versions)) };

		return { name, distTags, versions: manifests };
	};

	const service: Registry.Service = {
		kind: "fake",
		candidates: () => [registryUrl, ...Object.keys(options.mirrors ?? {})],

		preflight:
			options.preflightFails === true
				? Effect.fail(
						new RegistryUnreachableError(registryUrl, "no response within 10000ms", {
							timeoutMs: 10_000,
						}),
					)
				: Effect.void,

		packument: (name: string, registry: string): Effect.Effect<Packument, BundlerError> =>
			// The branches below fail with two different error classes, so the
			// callback's return type has to be named or it infers as a union of
			// Effect types rather than one Effect with a union error channel.
			Effect.suspend((): Effect.Effect<Packument, BundlerError> => {
				log.packuments.push(name);
				log.asked.push(`${registry} ${name}`);

				if (registry === registryUrl && options.unreachable?.includes(name)) {
					return Effect.fail(
						new RegistryUnreachableError(registryUrl, "connection refused"),
					);
				}
				if (registry === registryUrl && options.unauthorized?.includes(name)) {
					return Effect.fail(new AuthenticationError(registryUrl, 401, name));
				}

				const failures = remainingFailures.get(name) ?? 0;
				if (failures > 0) {
					remainingFailures.set(name, failures - 1);
					return Effect.fail(
						new RegistryUnreachableError(registryUrl, "connection reset"),
					);
				}

				const packument = buildPackument(name, registry, versionsOf(name, registry));
				return packument === null
					? Effect.fail(new PackageNotFoundError(name, registry))
					: Effect.succeed(packument);
			}),

		metadata: (
			manifest: PackageManifest,
			dist: PackageDist,
			registry: string,
		): Effect.Effect<FileMetadata, BundlerError> =>
			// Yields first, as a request would, so fibers of one wave ask concurrently.
			Effect.andThen(
				Effect.yieldNow,
				Effect.suspend((): Effect.Effect<FileMetadata, BundlerError> => {
					log.metadata.push(dist.filename);
					const failures = remainingMetadataFailures.get(dist.filename) ?? 0;
					if (failures > 0) {
						remainingMetadataFailures.set(dist.filename, failures - 1);
						return Effect.fail(
							new RegistryUnreachableError(registryUrl, "connection reset"),
						);
					}
					const spec = catalogs[registry]?.[manifest.name]?.[manifest.version];
					return Effect.succeed(
						spec?.perFile === true
							? fileMetadataOf(manifest, dist, spec)
							: { _tag: "Read", edges: manifest.edges },
					);
				}),
			),

		download: (
			manifest: PackageManifest,
			dist: PackageDist,
			registry: string,
		): Effect.Effect<Uint8Array, BundlerError> =>
			Effect.suspend(() => {
				const key = `${manifest.name}@${manifest.version}`;
				log.downloads.push(key);
				log.served.push(`${registry} ${key}`);
				const spec = catalogs[registry]?.[manifest.name]?.[manifest.version];
				const file =
					spec === undefined
						? undefined
						: filesOf(manifest.name, manifest.version, spec).find(
								(published) => published.filename === dist.filename,
							);
				const content = file?.content ?? tarballContent(manifest.name, manifest.version);
				const bytes = Effect.succeed(new TextEncoder().encode(content));
				return options.downloadGate === undefined
					? bytes
					: Effect.andThen(options.downloadGate, bytes);
			}),
		...(options.buildRequirements === undefined
			? {}
			: {
					buildRequirements: (_manifest: PackageManifest, dist: PackageDist) =>
						Effect.suspend(() => {
							const read = options.buildRequirements?.[dist.filename];
							return read === "unreachable"
								? Effect.fail(
										new RegistryUnreachableError(
											registryUrl,
											"connection reset",
										),
									)
								: Effect.succeed<BuildRequirements>(
										read ?? { _tag: "Read", requirements: [] },
									);
						}),
				}),
		...(options.probedSizes === undefined
			? {}
			: {
					size: (_manifest: PackageManifest, dist: PackageDist) =>
						Effect.suspend(() => {
							log.probed.push(dist.filename);
							return options.probeFails?.includes(dist.filename) === true
								? Effect.fail(
										new RegistryUnreachableError(
											registryUrl,
											"connection reset",
										),
									)
								: Effect.succeed(options.probedSizes?.[dist.filename]);
						}),
				}),
	};

	return { service, log };
};

/** `Registries` whose one backend, `service`, fetches for every ecosystem. */
export const layerServing = (service: Registry.Service): Layer.Layer<Registries> =>
	Layer.succeed(Registries)({ of: () => service });

/** Layer form, for `Effect.provide`, fetching for every ecosystem. */
export const layerFakeRegistry = (
	catalog: Catalog,
	options: FakeRegistryOptions = {},
): Layer.Layer<Registries> => layerServing(makeFakeRegistry(catalog, options).service);

/** What one file of a version that publishes its edges per file says about them. */
const fileMetadataOf = (
	manifest: PackageManifest,
	dist: PackageDist,
	spec: VersionSpec,
): FileMetadata => {
	const file = filesOf(manifest.name, manifest.version, spec).find(
		(published) => published.filename === dist.filename,
	);
	if (file?.unreadable !== undefined) return { _tag: "Unknown", reason: file.unreadable };
	const edges =
		file?.dependencies === undefined ? edgesOf(spec) : edgesIn(file.dependencies, "prod");
	return { _tag: "Read", edges };
};

/** A version's edges, in the order its blocks list them. */
const edgesOf = (spec: VersionSpec): ReadonlyArray<Edge<undefined>> => [
	...edgesIn(spec.dependencies, "prod"),
	...edgesIn(spec.optionalDependencies, "optional"),
	...edgesIn(spec.peerDependencies, "peer"),
];

const edgesIn = (
	block: Record<string, string> | undefined,
	label: string,
): ReadonlyArray<Edge<undefined>> =>
	Object.entries(block ?? {}).map(([name, requirement]) => ({
		name,
		requirement,
		optional: label === "optional",
		label,
		metadata: undefined,
	}));

const bare = (name: string): string =>
	name.startsWith("@") ? name.slice(name.indexOf("/") + 1) : name;

/** Naive "highest version" for default dist-tags — good enough for fixtures. */
const highest = (versions: ReadonlyArray<string>): string => {
	const sorted = versions.toSorted((a, b) => compareNumeric(a, b));
	return sorted[sorted.length - 1] ?? "0.0.0";
};

const compareNumeric = (a: string, b: string): number => {
	const pa = a.split(/[.-]/).map((n) => Number.parseInt(n, 10));
	const pb = b.split(/[.-]/).map((n) => Number.parseInt(n, 10));
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const x = pa[i] ?? 0;
		const y = pb[i] ?? 0;
		if (Number.isNaN(x) || Number.isNaN(y)) return a.localeCompare(b);
		if (x !== y) return x - y;
	}
	return 0;
};
