import type { LockedTree } from "@packall/core";

/**
 * What an input file says that changes how `PypiEcosystem` resolves the run:
 * the options of `PypiEcosystemOptions` of the same names.
 */
export type PypiFileOptions = {
	readonly requiresPython?: string | undefined;
	readonly constraints?: ReadonlyArray<string> | undefined;
	readonly hashes?:
		| ReadonlyMap<
				string,
				ReadonlyArray<{
					readonly marker: string | undefined;
					readonly hashes: ReadonlyArray<string>;
				}>
		  >
		| undefined;
};

/**
 * An input file's `settings`, as PyPI's reader gives them and its plugin takes
 * them back.
 */
export class PypiFileSettings {
	readonly options: PypiFileOptions;
	readonly #production: (() => LockedTree) | undefined;

	constructor(options: PypiFileOptions, production?: () => LockedTree) {
		this.options = options;
		this.#production = production;
	}

	productionLock(): LockedTree | undefined {
		return this.#production?.();
	}
}

/** The settings for `options`, or `undefined` when they set nothing. */
export const settingsOf = (options: PypiFileOptions): PypiFileSettings | undefined =>
	options.requiresPython === undefined &&
	(options.constraints ?? []).length === 0 &&
	(options.hashes?.size ?? 0) === 0
		? undefined
		: new PypiFileSettings(options);
