import type { PackageDist } from "@packall/core";

/** Splits `@scope/name` into its parts. `scope` is undefined when unscoped. */
export const splitName = (
	name: string,
): { readonly scope: string | undefined; readonly bare: string } => {
	if (!name.startsWith("@")) return { scope: undefined, bare: name };
	const slash = name.indexOf("/");
	if (slash === -1) return { scope: undefined, bare: name };
	return { scope: name.slice(0, slash), bare: name.slice(slash + 1) };
};

/**
 * `@babel/core` + `7.24.0` -> `core-7.24.0.tgz`
 *
 * The scope is dropped, because that is what the registry serves. It is also
 * why a flat directory of tarballs cannot use this name — see {@link flatName}.
 */
export const tarballFileName = (name: string, version: string): string => {
	const { bare } = splitName(name);
	return `${bare}-${version}.tgz`;
};

/**
 * The path a registry serves one package tarball at, using `/` separators
 * regardless of host platform — these become tar entry names, and tar entries
 * are always POSIX.
 */
export const packagePath = (name: string, version: string): string =>
	`${name}/-/${tarballFileName(name, version)}`;

/**
 * The path of one published file within a registry-layout tree: the shape of
 * {@link packagePath}, under the name the registry served the file as.
 */
export const distPath = (name: string, dist: PackageDist): string => `${name}/-/${dist.filename}`;

/**
 * A collision-free name for one `name@version` that is safe as a file name:
 * `@types/react@19.2.18` becomes `@types-react@19.2.18`.
 *
 * **The scope's `@` stays.** Dropping it — which this did, matching `npm pack`
 * — put `@something/somewhat` and `something-somewhat` on the same file name,
 * and the run reported two artifacts for the one file that survived. Keeping it
 * makes that impossible by construction rather than by a check, because an
 * unscoped npm name may not begin with `@`.
 *
 * The version joins with `@` rather than `-` because `foo-bar-1.0.0` is
 * ambiguous by eye: `foo` at `bar-1.0.0`, or `foo-bar` at `1.0.0`?
 *
 * `@a/b-c` against `@a-b/c` still collides, so the engine checks before
 * downloading. The leading `@` is safe here in a way it is not inside an
 * archive: tar's splice convention applies to the entry list, which the
 * archiver guards with `./`. These are output paths, not entries.
 */
export const fileSafeName = (name: string, version: string): string => {
	const { scope, bare } = splitName(name);
	const prefix = scope === undefined ? bare : `${scope}-${bare}`;
	return `${prefix}@${version}`;
};

/**
 * The file name of one package tarball in a flat directory:
 * `@types-react@19.2.18.tgz`, which is {@link fileSafeName} under the
 * tarball's own extension.
 *
 * It is not the registry file name. With the directories gone the name is all
 * there is to tell two packages apart, and the registry one drops the scope,
 * which would put `@types/node` and `node` on the same file. The name is free
 * to differ — `npm publish <tarball>` reads a package's name and version from
 * the `package.json` inside it, not from what the file is called.
 */
export const flatName = (name: string, version: string): string =>
	`${fileSafeName(name, version)}.tgz`;
