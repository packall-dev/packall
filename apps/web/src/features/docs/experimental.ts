import { docsScope } from "./versions";

/** The packages whose pages carry the Experimental badge. A package that graduates leaves it. */
const experimentalPackages: ReadonlySet<string> = new Set(["pypi"]);

/** Whether the page at `path` documents an experimental package, in any edition. */
export function isExperimentalPage(path: string): boolean {
	const scope = docsScope(path);
	return scope.kind !== "general" && experimentalPackages.has(scope.pkg);
}
