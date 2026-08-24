/**
 * The on-disk shape of a bundle.
 *
 * Under every layout but `flat`, everything is laid out exactly the way a
 * registry serves it:
 *
 *     lodash/-/lodash-4.17.21.tgz
 *     @babel/core/-/core-7.24.0.tgz
 *
 * That is not an Artifactory convention — it is the path structure in every
 * `dist.tarball` URL npm publishes. See `notes/requirements.md` § FR-12 for
 * what that buys.
 *
 * The one shape worth noticing before editing anything here: a scoped
 * package's file name drops the scope, so `@babel/core` becomes
 * `core-7.24.0.tgz` under an `@babel/core/-/` directory.
 *
 * `flat` layout is the exception; `bundlePath` is where the two part company.
 */

import { Layout } from "./enums/layout.js";

/** Splits `@scope/name` into its parts. `scope` is undefined when unscoped. */
export const splitName = (
	name: string,
): { readonly scope: string | undefined; readonly bare: string } => {
	if (!name.startsWith("@")) return { scope: undefined, bare: name };
	const slash = name.indexOf("/");
	if (slash === -1) return { scope: undefined, bare: name };
	return { scope: name.slice(0, slash), bare: name.slice(slash + 1) };
};

/** `@babel/core` + `7.24.0` -> `core-7.24.0.tgz` */
export const tarballFileName = (name: string, version: string): string => {
	const { bare } = splitName(name);
	return `${bare}-${version}.tgz`;
};

/**
 * The path of one package tarball within a bundle, using `/` separators
 * regardless of host platform — these become tar entry names, and tar entries
 * are always POSIX.
 */
export const packagePath = (name: string, version: string): string =>
	`${name}/-/${tarballFileName(name, version)}`;

/** File name of the manifest that ships inside every bundle. */
export const MANIFEST_FILE = "bundle-manifest.json";

/** File name of the short import guide that ships inside every bundle. */
export const README_FILE = "IMPORT.md";

/**
 * A flat, collision-free file name for one `name@version`.
 *
 * It is the spec, with the one character a file name cannot hold taken out:
 * `@types/react@19.2.18` becomes `@types-react@19.2.18.tgz`. So the name of the
 * file answers the question somebody has when they are looking at a directory
 * of them — which package, and which version — in the notation they would have
 * typed to ask for it.
 *
 * The version is joined with `@` rather than `-` for the same reason. A
 * hyphen made `foo-bar-1.0.0` ambiguous by eye: package `foo` at `bar-1.0.0`,
 * or `foo-bar` at `1.0.0`? npm's own syntax has no such problem, because a
 * package name may not contain `@` beyond its scope.
 *
 * **The scope's `@` stays**, and it is the difference between a correct bundle
 * and a quietly incomplete one.
 *
 * Dropping it — which this did, matching what `npm pack` produces — meant
 * `@something/somewhat` and `something-somewhat` were both
 * `something-somewhat-1.0.0.tgz`. Two different packages, one path: the second
 * landed on the first, and the run reported two artifacts for the one file that
 * survived. A bundle short a package, called complete, found at the far end of
 * an air gap.
 *
 * Keeping the `@` makes that impossible by construction rather than by a check,
 * because an unscoped npm name may not begin with one. It is also the more
 * honest name: the scope is part of what the package *is*, and a directory of
 * archives that has forgotten which ones were scoped is a directory somebody
 * has to cross-reference against a manifest.
 *
 * It does not make every collision impossible — `@a/b-c` and `@a-b/c` still
 * meet — so the run still checks before downloading anything. That pair is
 * pathological; the scoped-against-unscoped one is `@babel/core` beside
 * `babel-core`, which is a real migration somebody could be bundling.
 *
 * The leading `@` is safe here in a way it is not inside the archive: tar's
 * splice convention applies to the *file list* it is given, which is what
 * `archive.ts` guards with `./`. These are output paths, not entries.
 */
export const flatName = (name: string, version: string): string => {
	const { scope, bare } = splitName(name);
	const prefix = scope === undefined ? bare : `${scope}-${bare}`;
	return `${prefix}@${version}.tgz`;
};

/**
 * Name of the archive produced for one root spec in `per-spec` layout.
 *
 * The same rule as {@link flatName}, which is where the reasoning lives — a
 * per-spec archive and a `flat` package tarball are both "one file in a
 * directory, named for what is in it", and there is no reason for a directory
 * of bundles and a directory of packages to be read differently.
 */
export const perSpecArchiveName = flatName;

/**
 * The path of one package tarball within a bundle. The one place the two
 * shapes are chosen between, so a manifest and the tree it describes cannot
 * drift apart.
 *
 * `flat` keeps a file name and no directories, and uses {@link flatName}
 * rather than the registry file name: with the directories gone that name is
 * all there is to tell two packages apart, and the registry one drops the
 * scope, which would put `@types/node` and `node` on the same file. The name
 * is free to differ — `npm publish <tarball>` reads a package's name and
 * version from the `package.json` inside it, not from what the file is
 * called.
 */
export const bundlePath = (layout: Layout, name: string, version: string): string =>
	layout === Layout.Flat ? flatName(name, version) : packagePath(name, version);

/** Name of the archive produced in `single` layout. */
export const singleArchiveName = (base = "bundle"): string => `${base}.tgz`;

/** Shared by both guides. */
type GuideOptions = {
	readonly packageCount: number;
	readonly createdAt: string;
	readonly toolVersion: string;
	readonly layout: Layout;
};

/**
 * The import guide written into each bundle.
 *
 * Kept short and copy-pasteable on purpose: whoever opens this is mid-task on a
 * restricted network and does not want prose.
 *
 * Layout-aware, because the instructions genuinely differ — a registry-layout
 * tree uploads into Artifactory as it stands and a flat directory does not, and
 * a guide that said otherwise would be discovered to be wrong by somebody who
 * can no longer look anything up.
 */
export const importGuide = (options: GuideOptions): string =>
	options.layout === Layout.Flat ? flatGuide(options) : treeGuide(options);

const treeGuide = (options: GuideOptions): string =>
	`# Importing this bundle

${options.packageCount} package tarball(s), laid out exactly as an npm registry serves them:

    <package-name>/-/<file>.tgz
    @<scope>/<name>/-/<file>.tgz

Created ${options.createdAt} by packall ${options.toolVersion}.
See ${MANIFEST_FILE} for the full list with checksums.

## JFrog Artifactory

Unpack, then upload the tree into a **local npm** repository. The layout already
matches what Artifactory expects, so no path rewriting is needed:

    tar -xzf <this-bundle>.tgz -C ./bundle
    jf rt upload "bundle/(**)" "<npm-local-repo>/{1}" --flat=false

## Verdaccio / Nexus / any npm registry

Publish each tarball individually:

    find ./bundle -name '*.tgz' -exec npm publish --registry <url> {} \\;

## Verifying before import

    node -e "const m=require('./bundle/${MANIFEST_FILE}');console.log(m.packages.length+' packages')"

Every entry in ${MANIFEST_FILE} carries the integrity string the source registry
advertised, and each tarball was checked against it at download time.
`;

const flatGuide = (options: GuideOptions): string =>
	`# Importing this bundle

${options.packageCount} package tarball(s), side by side in this one directory:

    <name>@<version>.tgz
    @<scope>-<name>@<version>.tgz

Created ${options.createdAt} by packall ${options.toolVersion}.
See ${MANIFEST_FILE} for the full list with checksums.

## Publishing into a registry

\`npm publish\` reads each package's name and version from the \`package.json\`
inside its tarball, so neither the file names nor the order matter:

    for f in *.tgz; do npm publish --registry <url> "$f"; done

For a tree that uploads into Artifactory as it stands, use --layout dir instead.

## Verifying before import

    node -e "const m=require('./${MANIFEST_FILE}');console.log(m.packages.length+' packages')"

Every entry in ${MANIFEST_FILE} carries the integrity string the source registry
advertised, and each tarball was checked against it at download time.
`;
