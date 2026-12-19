import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { MAX_TIMEOUT_MS } from "../../limits.js";
import type { Parsed } from "../command.js";
import { InputError } from "./input-error.js";

export const validateNumbers = (config: Parsed) => {
	const limits = [
		["concurrency", Option.getOrUndefined(config.concurrency), 1],
		["timeout", Option.getOrUndefined(config.timeout), 1, MAX_TIMEOUT_MS],
		["retries", Option.getOrUndefined(config.retries), 0],
		["max-versions", Option.getOrUndefined(config.maxVersions), 1],
		["layout-threshold", Option.getOrUndefined(config.layoutThreshold), 0],
		["platform-threshold", Option.getOrUndefined(config.platformThreshold), 0],
	] as const;
	for (const [flag, value, minimum, maximum] of limits) {
		if (value === undefined) continue;
		if (
			!Number.isSafeInteger(value) ||
			value < minimum ||
			(maximum !== undefined && value > maximum)
		) {
			const range = maximum === undefined ? `${minimum} or more` : `${minimum} to ${maximum}`;
			return Effect.fail(
				new InputError(`--${flag} takes an integer, ${range}, and was given ${value}.`),
			);
		}
	}
	return Effect.void;
};
