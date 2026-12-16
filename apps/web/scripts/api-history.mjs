// First appearances in the public entry points of the npm tarballs through 0.6.1.
// In 0.0.1 Layout, Progress and Npmrc were unrelated module namespaces.
const published = {
	"@packall/cli": {
		"0.0.1": "bundleCommand cli",
		"0.2.0": "descriptors flagDescriptors",
	},
	"@packall/core": {
		"0.0.1": `
			ArchiveError AuthenticationError BundleArtifact BundleContext BundleOptions BundleResult
			BundlerError IntegrityError InvalidInputFileError InvalidSpecError NoMatchingVersionsError
			OutputError PackageDist PackageManifest PackageNotFoundError PackageSpec Packument
			PlanSummary PlatformFilter PlatformTarget ProgressEvent Registry RegistryResponseError
			RegistryUnreachableError Resolution ResolveOptions ResolvedPackage RootResolution Selector
			VersionNotFoundError allPlatforms bundle bundleResolved defaultBundleOptions
			defaultResolveOptions parsePlatformTarget parseSpec parseSpecs plan plannedOutputs
			platformTargets resolve summarize withLayout`,
		"0.1.0": `
			ArtifactKind BundleManifest InputFileKind InputFileOptions InputFileResult Layout Layouts
			LockedEdge LockedPackage LockedResolveOptions LockedRoot LockedTree LockfileError
			LockfileIncompleteError LockfileOutOfDateError MANIFEST_FILE MANIFEST_VERSION ManifestEntry
			OptionalFlagRecordOrAbsentSchema OptionalFlagRecordSchema OptionalStringArraySchema
			OptionalStringRecordSchema PackageKey Phase PlannedOutput Progress README_FILE Reason
			ResolutionWarning StringArraySchema StringRecordSchema ValueOf VerificationResult
			buildManifest bundleLocked dedupeSpecs digestOf emitProgress formatPlatformFilter
			formatSelector formatSpec hexDigestOf importGuide indexPackages isRecord
			layerCallbackProgress layerSilentProgress makeProgressCollector packageKey
			perSpecArchiveName planLocked readInputFile resolveLocked serializeManifest singleArchiveName
			tolerant verifyIntegrity`,
		"0.2.0": "ArchiveResult Archiver CreateArchiveOptions IntegrityAlgorithm createArchive",
		"0.5.1": "RegistryResponseUnavailableError",
	},
	"@packall/core/node": {
		"0.2.0": "layerArchiver",
		"0.5.0": "currentPlatform",
	},
	"@packall/registry-npm": {
		"0.0.1":
			"Credentials NpmRegistryOptions NpmrcConfig RetryPolicy defaultRetryPolicy layer make noRetry",
		"0.1.0": `
			DEFAULT_PREFLIGHT_TIMEOUT DEFAULT_REQUEST_TIMEOUT LoadedNpmrc authorizationHeader
			connectTimeoutFor credentialKeys credentialsFor defaultRegistry emptyNpmrc
			encodePackageName isTransient mergeNpmrc nerfDart normalizeRegistry parseNpmrc
			parsePackument preflightTimeoutFor registryForPackage retrying scheduleFor tarballUrl`,
		"0.3.0": "TlsConfig TlsSettings describeTransport strictTls tlsConfigFor transportHint",
		"0.5.1": "TransportFailureVisibility",
	},
	"@packall/registry-npm/node": {
		"0.2.0": "LoadedNpmrc loadNpmrc",
		"0.3.0": "ResolvedTls resolveTls",
	},
};

// Members shipped with their owner share its label. Keep subsequent additions
// scoped to the import path, including the two histories of LoadedNpmrc.
const additions = {
	"@packall/cli": {
		next: {
			descriptors: [
				"accessible",
				"color",
				"config",
				"ecosystem",
				"experimental",
				"experimentalPolicy",
				"experimentalStrict",
				"noConfig",
				"nonInteractive",
				"platformThreshold",
				"printConfig",
				"python",
				"registryFallback",
				"saveConfig",
				"sdist",
				"spec",
				"specFile",
				"forceSpec.routing",
				"npmrc.ecosystem",
				"optional.ecosystem",
				"peer.ecosystem",
				"registry.routing",
				"rewriteTarballHost.ecosystem",
			],
		},
	},
	"@packall/core": {
		"0.1.0": {
			Registry: ["Service"],
			RegistryUnreachableError: ["timeoutMs", "options.timeoutMs"],
		},
		"0.3.0": { RegistryUnreachableError: ["options.hint"] },
		"0.4.0": { ArtifactKind: ["File"], Layout: ["Flat"] },
		next: {
			BundleManifest: ["registries", "roots[].environments", "options.platformThreshold"],
			BundleOptions: ["platformThreshold"],
			BundleResult: ["sizes", "unverifiedFiles"],
			InputFileKind: ["Manifest"],
			InputFileOptions: ["included"],
			InputFileResult: ["lockable", "settings"],
			IntegrityError: ["filename"],
			LockedResolveOptions: ["resolvesFresh", "specs"],
			LockedTree: ["refresh", "unbundled"],
			LockfileOutOfDateError: ["missing[].registry"],
			ManifestEntry: ["ecosystem", "files", "registry"],
			NoMatchingVersionsError: ["environment", "registry"],
			OutputError: ["existing", "problem", "options.problem", "options.existing"],
			PackageDist: ["filename", "hashes", "size"],
			PackageManifest: ["dists", "edges", "metadata"],
			PackageNotFoundError: ["asked"],
			PackageSpec: ["condition", "ecosystem", "features"],
			Phase: ["Measure"],
			PlannedOutput: ["ecosystem"],
			PlatformFilter: ["raw"],
			ProgressEvent: ["ecosystem", "label"],
			Reason: ["label"],
			"Registry.Service": ["buildRequirements", "candidates", "metadata", "size"],
			Resolution: ["platformFiles"],
			ResolveOptions: ["ecosystems", "registryFallback"],
			ResolvedPackage: ["ecosystem", "environments", "registry"],
			RootResolution: ["ecosystem", "edge", "environments", "leftOut"],
			VersionNotFoundError: ["registry"],
			buildManifest: ["input.registries"],
			defaultBundleOptions: ["registryFallback", "platformThreshold"],
			defaultResolveOptions: ["registryFallback"],
			importGuide: ["options.sections", "options.fileReport"],
			perSpecArchiveName: ["root.ecosystem", "root.name", "root.version"],
		},
	},
	"@packall/registry-npm": {
		"0.1.0": {
			NpmRegistryOptions: ["preflightTimeoutMs", "requestTimeoutMs"],
			RetryPolicy: ["baseDelayMs", "maxDelayMs"],
			defaultRetryPolicy: ["baseDelayMs", "maxDelayMs"],
			noRetry: ["baseDelayMs", "maxDelayMs"],
		},
		"0.5.1": { NpmRegistryOptions: ["transportFailureVisibility"] },
		next: {
			LoadedNpmrc: ["tls", "warnings"],
			NpmRegistryOptions: ["probeSizes", "registries"],
		},
	},
	"@packall/registry-npm/node": {
		"0.3.0": { LoadedNpmrc: ["tls", "warnings"] },
	},
};

const versions = new Map();
for (const [specifier, releases] of Object.entries(published)) {
	for (const [version, names] of Object.entries(releases)) {
		for (const name of names.trim().split(/\s+/)) {
			const key = `${specifier}#${name}`;
			if (versions.has(key)) throw new Error(`Duplicate API history for ${key}`);
			versions.set(key, version);
		}
	}
}

export function apiHistory(specifier, name, declaredSince = "next") {
	const members = new Map();
	for (const [version, entries] of Object.entries(additions[specifier] ?? {})) {
		if (!Object.hasOwn(entries, name)) continue;
		for (const member of entries[name]) members.set(member, version);
	}
	return { since: versions.get(`${specifier}#${name}`) ?? declaredSince, members };
}
