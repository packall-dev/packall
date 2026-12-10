import type { PypiEcosystemOptions } from "./ecosystem.js";

/** What an input file says that changes how `PypiEcosystem` resolves the run. */
export type PypiFileOptions = Pick<
	PypiEcosystemOptions,
	"requiresPython" | "constraints" | "hashes"
>;

/**
 * An input file's `settings`, as PyPI's reader gives them and its plugin takes
 * them back. A class, so the plugin tells its own settings from any other
 * value without a cast.
 */
export class PypiFileSettings {
	readonly options: PypiFileOptions;

	constructor(options: PypiFileOptions) {
		this.options = options;
	}
}

/** The settings for `options`, or `undefined` when they set nothing. */
export const settingsOf = (options: PypiFileOptions): PypiFileSettings | undefined =>
	options.requiresPython === undefined &&
	(options.constraints ?? []).length === 0 &&
	(options.hashes?.size ?? 0) === 0
		? undefined
		: new PypiFileSettings(options);
