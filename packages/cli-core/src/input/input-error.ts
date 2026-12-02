/** The command line, or a file it names, cannot make a run. */
export class InputError extends Error {
	readonly _tag = "InputError" as const;

	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = "InputError";
	}
}
