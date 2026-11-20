/**
 * The command line or the files it names cannot make a run: no specs, specs
 * that do not parse, a `--platform` value that names no platform, or no single
 * lockfile to pin to.
 *
 * Its message says what to change, and is printed as `Input: <message>`.
 */
export class InputError extends Error {
	readonly _tag = "InputError" as const;

	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = "InputError";
	}
}
