import * as Effect from "effect/Effect";

import type { BundlerError } from "./errors.js";
import { NoMatchingVersionsError, PackageNotFoundError, VersionNotFoundError } from "./errors.js";
import type { Packument } from "./registry.js";
import type { Registries } from "./registry.js";
import { registryFor } from "./registry.js";

/** A package's metadata, and the registry it came from. */
export type RegistryAnswer = {
	readonly packument: Packument;
	/** The registry that knew the package. It serves every version the run takes. */
	readonly registry: string;
	/** Whether the package had another registry to ask. */
	readonly contested: boolean;
};

/**
 * Asks a package's registries in order and returns the first that knows it.
 * `ecosystem` is the id of the package's ecosystem, whose backend is asked.
 *
 * Without `fallback` only the first is asked. With it, a registry answering
 * that it does not know the package moves on to the next, and any other
 * failure ends the run. A package none of them knows fails with one
 * `PackageNotFoundError` naming each that was asked.
 */
export const askRegistries = (
	ecosystem: string,
	name: string,
	fallback: boolean,
): Effect.Effect<RegistryAnswer, BundlerError, Registries> =>
	Effect.gen(function* () {
		const registry = yield* registryFor(ecosystem);
		const candidates = registry.candidates(name);
		const [first, ...rest] = candidates;
		const contested = rest.length > 0;

		if (!fallback || !contested) {
			const packument = yield* registry.packument(name, first);
			return { packument, registry: first, contested };
		}

		for (const candidate of candidates) {
			const packument = yield* registry
				.packument(name, candidate)
				.pipe(
					Effect.catch((error) =>
						error._tag === "PackageNotFoundError"
							? Effect.succeed(undefined)
							: Effect.fail(error),
					),
				);
			if (packument !== undefined) return { packument, registry: candidate, contested };
		}

		return yield* Effect.fail(new PackageNotFoundError(name, first, rest));
	});

/**
 * Names the registry in an error about the versions it holds, when the package
 * had another registry to ask. Versions are never merged across registries, so
 * the one that answered is where the version would have had to be.
 */
export const namingRegistry =
	(answer: RegistryAnswer) =>
	(error: BundlerError): BundlerError => {
		if (!answer.contested) return error;

		switch (error._tag) {
			case "VersionNotFoundError":
				return new VersionNotFoundError(
					error.packageName,
					error.version,
					error.available,
					answer.registry,
				);
			case "NoMatchingVersionsError":
				return new NoMatchingVersionsError(
					error.packageName,
					error.selector,
					error.available,
					answer.registry,
					error.environment,
				);
			default:
				return error;
		}
	};
