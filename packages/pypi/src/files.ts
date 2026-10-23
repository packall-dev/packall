import { normalizeName } from "./names.js";

const SDIST_RE = /\.(?:tar\.gz|tar\.bz2|tar\.xz|tgz|zip)$/i;

/**
 * The version a distribution file of `project` holds, read from its name, or
 * `undefined` for a file that is neither a wheel nor an sdist.
 *
 * A wheel's name escapes every `-` inside its parts, so the version is its
 * second part: `requests-2.32.3-py3-none-any.whl`. An sdist's name may keep a
 * `-` from an older project name, so the version is what follows the prefix
 * that normalizes to the project's name: `python-dateutil-2.9.0.tar.gz`.
 */
export const versionOfFile = (project: string, filename: string): string | undefined => {
	if (filename.toLowerCase().endsWith(".whl")) {
		const [, version] = filename.split("-");
		return version === undefined || version.length === 0 ? undefined : version;
	}

	const stem = filename.replace(SDIST_RE, "");
	if (stem === filename) return undefined;

	const wanted = normalizeName(project);
	for (let dash = stem.indexOf("-"); dash > 0; dash = stem.indexOf("-", dash + 1)) {
		if (normalizeName(stem.slice(0, dash)) === wanted) {
			const version = stem.slice(dash + 1);
			return version.length === 0 ? undefined : version;
		}
	}
	return undefined;
};
