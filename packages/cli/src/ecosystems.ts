import * as Option from "effect/Option";

import type { Ecosystem, Ecosystems } from "@packall/core";
import { makeEcosystems } from "@packall/core";
import type { NpmEcosystemOptions } from "@packall/registry-npm";
import { NpmEcosystem } from "@packall/registry-npm";

export const npm = new NpmEcosystem();

/**
 * The router for a run: every ecosystem the command has, with `--ecosystem` as
 * the default. `npmOptions` are the flags npm reads: which edges it follows,
 * and the platforms `--platform` named.
 */
export const ecosystemsFor = (
	chosen: Option.Option<typeof npm.id>,
	npmOptions: Partial<NpmEcosystemOptions> = {},
): Ecosystems => {
	const ecosystemById = {
		[npm.id]: new NpmEcosystem(npmOptions),
	} as const satisfies Readonly<Record<string, Ecosystem>>;

	return makeEcosystems(
		Option.match(chosen, {
			onNone: () => ecosystemById[npm.id],
			onSome: (id) => ecosystemById[id],
		}),
		Object.values(ecosystemById),
	);
};
