import type { PackageDist } from "@packall/core";

/** `scope` is undefined when unscoped. */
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
 * The registry serves the file without its scope, so a flat directory of tarballs cannot use this
 * name. See {@link flatName}.
 */
export const tarballFileName = (name: string, version: string): string => {
	const { bare } = splitName(name);
	return `${bare}-${version}.tgz`;
};

/**
 * The path a registry serves one package tarball at. Always `/`-separated, because these become tar
 * entry names.
 */
export const packagePath = (name: string, version: string): string =>
	`${name}/-/${tarballFileName(name, version)}`;

/**
 * The path of one published file within a registry-layout tree: the shape of
 * {@link packagePath}, under the name the registry served the file as.
 */
export const distPath = (name: string, dist: PackageDist): string => `${name}/-/${dist.filename}`;

/**
 * A name for one `name@version` that is safe as a file name: `@types/react@19.2.18` becomes
 * `@types-react@19.2.18`.
 *
 * The scope's `@` stays, so `@something/somewhat` and `something-somewhat` differ: an unscoped npm
 * name may not begin with `@`. The version joins with `@` because `foo-bar-1.0.0` could be `foo` at
 * `bar-1.0.0`.
 *
 * `@a/b-c` and `@a-b/c` still collide, so the engine checks before downloading.
 */
export const fileSafeName = (name: string, version: string): string => {
	const { scope, bare } = splitName(name);
	const prefix = scope === undefined ? bare : `${scope}-${bare}`;
	return `${prefix}@${version}`;
};

/**
 * The file name of one package tarball in a flat directory: `@types-react@19.2.18.tgz`.
 *
 * The registry file name drops the scope, which would put `@types/node` and `node` on the same
 * file. `npm publish <tarball>` reads the name and version from the `package.json` inside, so the
 * file name is free to differ.
 */
export const flatName = (name: string, version: string): string =>
	`${fileSafeName(name, version)}.tgz`;
