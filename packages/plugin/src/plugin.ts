import type * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import type { Ecosystem, Inventory, LockedTree, Registry } from "@packall/core";
import type { Details } from "./metadata.js";
import { detailsOf, settingsOf } from "./metadata.js";
import type { RunInputs } from "./run-inputs.js";
import type * as Setting from "./setting.js";

export { parseDisplay, settingsOf as snapshotSettings, validateId } from "./metadata.js";
export type { Details } from "./metadata.js";

/** @since next */
export type Notice = { readonly kind: "progress" | "warning"; readonly message: string };

/**
 * Request IDs are positions in the whole run. Use them unchanged in the inventory.
 * Declare the "plan" capability to accept planning calls. A plan resolves without
 * installing or staging. In bundle mode call stage once per payload ID. The host
 * copies the bytes and chooses all staging and output paths. Stop on abort.
 * @since next
 */
export type BundleInputs<S extends Setting.Fields> = RunInputs<S> & {
	readonly registration: string;
	readonly requests: ReadonlyArray<Pick<Inventory["requests"][number], "id" | "spec">>;
	readonly signal: AbortSignal;
	readonly emit: (event: Notice) => void;
} & (
		| { readonly mode: "plan" }
		| {
				readonly mode: "bundle";
				readonly stage: (payloadId: string, bytes: Uint8Array) => void;
		  }
	);

/**
 * A manager returns one inventory. It can report notices through `emit` or
 * yield them before returning. Services are inferred from the Effect.
 * @since next
 */
export type Preparation<R = never> =
	| Effect.Effect<Inventory, Error, R>
	| Promise<Inventory>
	| AsyncGenerator<Notice, Inventory>;

/**
 * The tree to plan for this run and any warnings about the selection. A host
 * emits each warning once per registration across replans. Only the settled
 * selection contributes lock warnings to the final report.
 * @since next
 */
export type LockSelection = {
	readonly tree: LockedTree;
	readonly warnings?: readonly string[];
};

/**
 * Parsing can use the rules before the host opens a registry. Only the rules
 * for the registration that owns a lock receive its parsed tree. They may
 * return a `lockSelection` on the ecosystem to narrow it without changing
 * the caller's tree. The host ignores selections from all other registrations
 * and validates the selected tree before opening any backend. `fileSettings`
 * carries this engine’s manifest settings followed by its lockfile settings.
 * @since next
 */
export type Engine<Inputs, R> = {
	readonly rules: (
		inputs: Inputs & {
			readonly lockfile?: LockedTree;
			readonly fileSettings?: readonly unknown[];
		},
	) => Ecosystem & {
		readonly lockSelection?: LockSelection;
	};
	readonly registry: (inputs: Inputs) => Effect.Effect<Registry.Service, Error, R>;
	readonly prepareBundle?: never;
};

/** @since next */
export type Manager<Inputs, R> = {
	readonly prepareBundle: (inputs: Inputs) => Preparation<R>;
	readonly rules?: never;
	readonly registry?: never;
};

type Declaration<S extends Setting.Fields> = Details & {
	readonly settings?: S;
} & (keyof S extends never ? unknown : { readonly settings: S });

type Defined<S extends Setting.Fields> = {
	/** Safe for discovery. Includes serialized, non-secret defaults only. */
	readonly metadata: ReturnType<typeof detailsOf>;
	readonly settings: S;
};

/**
 * A plugin whose settings and services may differ from the next plugin's.
 * Use this constraint for collections and retain the inferred type to call a hook.
 * @since next
 */
export type Any = Defined<Setting.Fields> & (Engine<never, unknown> | Manager<never, unknown>);

/**
 * The services a host must supply when it calls this plugin.
 * @since next
 */
export type Requirements<P extends Any> =
	P extends Engine<never, infer R> ? R : P extends Manager<never, infer R> ? R : never;

// A second installed copy of the SDK must recognize the same frozen definition.
// The non-enumerable marker does not carry over to a spread with different hooks.
const marker = Symbol.for("@packall/plugin/Plugin");

/** @since next */
export const isPlugin = (value: unknown): value is Any =>
	Predicate.isObject(value) && Object.hasOwn(value, marker) && value[marker] === value;

/**
 * Supply both engine hooks or just the manager hook. Throws on invalid
 * declarations, including ambiguous option names. No hook or setting validator runs.
 * @since next
 */
export function make<const S extends Setting.Fields = {}, R = never>(
	definition: Declaration<S> & Engine<RunInputs<S>, R>,
): Defined<S> & Engine<RunInputs<S>, R>;
export function make<const S extends Setting.Fields = {}, R = never>(
	definition: Declaration<S> & Manager<BundleInputs<S>, R>,
): Defined<S> & Manager<BundleInputs<S>, R>;
export function make(
	definition: Details & { readonly settings?: Setting.Fields } & (
			| Engine<never, unknown>
			| Manager<never, unknown>
		),
): Any {
	if (!Predicate.isObject(definition)) throw new TypeError("Expected a plugin definition");
	const { rules, registry, prepareBundle } = definition;
	const settings = settingsOf(definition.settings);
	if (
		typeof rules === "function" &&
		typeof registry === "function" &&
		prepareBundle === undefined
	) {
		return seal({
			metadata: detailsOf(definition, settings, "engine"),
			settings,
			rules,
			registry,
		});
	}
	if (typeof prepareBundle === "function" && rules === undefined && registry === undefined) {
		return seal({
			metadata: detailsOf(definition, settings, "manager"),
			settings,
			prepareBundle,
		});
	}
	throw new TypeError("A plugin requires either rules and registry or prepareBundle");
}

function seal(plugin: Any): Any {
	// Serializing a registration must not include schemas or secret defaults.
	Object.defineProperty(plugin, "settings", { enumerable: false });
	Object.defineProperty(plugin, marker, { value: plugin });
	return Object.freeze(plugin);
}
