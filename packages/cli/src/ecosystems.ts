import * as Option from "effect/Option";

import type { Ecosystem, Ecosystems } from "@packall/core";
import { makeEcosystems } from "@packall/core";
import { NpmEcosystem } from "@packall/registry-npm";

export const npm = new NpmEcosystem();

const ecosystemById = {
	[npm.id]: npm,
} as const satisfies Readonly<Record<string, Ecosystem>>;

/** The router for a run: every ecosystem the command has, with `--ecosystem` as the default. */
export const ecosystemsFor = (chosen: Option.Option<keyof typeof ecosystemById>): Ecosystems =>
	makeEcosystems(
		Option.match(chosen, { onNone: () => npm, onSome: (id) => ecosystemById[id] }),
		Object.values(ecosystemById),
	);
