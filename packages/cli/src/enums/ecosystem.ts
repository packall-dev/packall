import type { ValueOf } from "@packall/core";
import { npm } from "../ecosystems.js";

/** The ecosystems this command bundles from, by id. */
export const Ecosystem = {
	Npm: npm.id,
} as const;

export type Ecosystem = ValueOf<typeof Ecosystem>;

export const Ecosystems: ReadonlyArray<Ecosystem> = Object.values(Ecosystem);
