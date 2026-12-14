import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { Inventory } from "@packall/core";
import type { Plugin, RunInputs, Setting } from "@packall/plugin";
import { BundleError } from "./events.js";
import type { reporter } from "./events.js";
import type { Route } from "./routing.js";

const text = Schema.NonEmptyString;
const strings = Schema.Array(text);
const position = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const environments = Schema.optional(strings);
const InventorySchema = Schema.Struct({
	registration: text,
	requests: Schema.NonEmptyArray(
		Schema.Struct({
			id: position,
			spec: text,
			environments,
			targets: Schema.Array(
				Schema.Struct({ name: text, version: text, members: Schema.NonEmptyArray(text) }),
			),
		}),
	),
	packages: Schema.Array(
		Schema.Struct({
			id: text,
			name: text,
			version: text,
			registry: text,
			environments,
			reasons: Schema.Array(
				Schema.Union([
					Schema.Struct({ _tag: Schema.Literal("Root"), spec: text }),
					Schema.Struct({ _tag: Schema.Literal("Edge"), from: text, label: text }),
				]),
			),
			files: Schema.NonEmptyArray(
				Schema.Struct({
					payloadId: text,
					metadata: Schema.Record(Schema.String, Schema.Unknown),
				}),
			),
		}),
	),
	groups: Schema.Array(
		Schema.Struct({
			id: text,
			prefixable: Schema.Boolean,
			requestIds: Schema.optional(Schema.NonEmptyArray(position)),
			files: Schema.NonEmptyArray(Schema.Struct({ payloadId: text, relativePath: text })),
		}),
	),
	payloads: Schema.NonEmptyArray(
		Schema.Struct({
			id: text,
			filename: text,
			source: Schema.Union([Schema.Struct({ url: text }), Schema.Struct({ path: text })]),
			advertisedBytes: Schema.optional(position),
			hashes: Schema.Array(
				Schema.Struct({
					algorithm: text,
					digest: text,
					encoding: Schema.Literals(["base64", "hex"]),
				}),
			),
			placement: Schema.Union([
				Schema.Struct({
					_tag: Schema.Literal("Movable"),
					treePath: text,
					flatName: Schema.optional(text),
				}),
				Schema.Struct({ _tag: Schema.Literal("Fixed"), groupId: text }),
			]),
		}),
	),
	supportsManifestV2: Schema.Boolean,
	guide: Schema.optional(Schema.Struct({ contents: text, instructions: text })),
});

const decode = Schema.decodeUnknownSync(InventorySchema, { onExcessProperty: "error" });
const isNotice = Schema.is(
	Schema.Struct({ kind: Schema.Literals(["warning", "progress"]), message: text }),
);

type Inputs = Plugin.BundleInputs<Setting.Fields>;

function validate(
	result: unknown,
	registration: string,
	requests: Inputs["requests"],
	bytes: ReadonlyMap<string, Uint8Array>,
	dryRun: boolean,
) {
	const inventory = decode(result);
	if (inventory.registration !== registration || inventory.requests.length !== requests.length)
		throw new TypeError("Wrong registration or request count");
	checkRequests(inventory, requests);
	if (!dryRun) checkStaging(inventory, bytes);
	return inventory;
}

function checkRequests(inventory: Inventory, requests: Inputs["requests"]) {
	const joint = new Set(inventory.groups.flatMap((group) => group.requestIds ?? []));
	for (const [index, request] of inventory.requests.entries()) {
		const expected = requests[index];
		if (expected?.id !== request.id || expected.spec !== request.spec)
			throw new TypeError("Wrong request");
		if (!request.targets.length && !joint.has(request.id))
			throw new TypeError("Unassigned request");
	}
}

function checkStaging(inventory: Inventory, bytes: ReadonlyMap<string, Uint8Array>) {
	if (
		bytes.size !== inventory.payloads.length ||
		inventory.payloads.some((file) => !bytes.has(file.id))
	)
		throw new TypeError("Incomplete staging");
}

const consume = <R>(
	result: Plugin.Preparation<R>,
	emit: Inputs["emit"],
	abort: () => void,
): Effect.Effect<Inventory, unknown, R> => {
	if (Effect.isEffect(result)) {
		// A manager's finalizer can be waiting on a worker that only stops
		// when we abort. Signal it before interrupting and joining the fiber.
		return Effect.acquireUseRelease(Effect.forkChild(result), Fiber.join, (fiber, exit) => {
			if (Exit.isSuccess(exit)) return Effect.void;
			abort();
			return Fiber.interrupt(fiber);
		});
	}
	if (Predicate.isPromiseLike(result)) {
		// Synchronous progress can interrupt the caller before the next Effect
		// runs. Observe rejection now, even if nobody ever awaits the result.
		const observed = Promise.resolve(result).then(Exit.succeed, Exit.fail);
		return Effect.flatten(Effect.promise(() => observed));
	}
	const iterator: AsyncIterator<Plugin.Notice, Inventory> = result;
	let pending: Promise<IteratorResult<Plugin.Notice, Inventory>> | undefined;
	return Effect.gen(function* () {
		while (true) {
			const next = yield* Effect.tryPromise(() => {
				pending = iterator.next();
				return pending;
			});
			pending = undefined;
			if (next.done) return next.value;
			if (!isNotice(next.value)) return yield* Effect.fail(new TypeError("Invalid notice"));
			emit(next.value);
		}
	}).pipe(
		Effect.onError(() =>
			Effect.gen(function* () {
				abort();
				// A pending next can already be yielding from finally. Queuing
				// return behind it would skip the rest of the cleanup.
				yield* Effect.tryPromise(async () => {
					let step = await (pending ?? iterator.return?.());
					// oxlint-disable-next-line no-await-in-loop -- Each step determines whether another one exists.
					while (step && !step.done) step = await iterator.next();
				}).pipe(Effect.ignore);
			}),
		),
	);
};

export const prepareManager = <R>(
	prepare: Plugin.Manager<Inputs, R>["prepareBundle"],
	registration: string,
	inputs: RunInputs<Setting.Fields>,
	routes: readonly Route[],
	dryRun: boolean,
	log: ReturnType<typeof reporter>,
) =>
	Effect.gen(function* () {
		const requests = Object.freeze(routes.map(({ id, spec }) => Object.freeze({ id, spec })));
		const controller = new AbortController();
		const { signal } = controller;
		const bytes = new Map<string, Uint8Array>();
		yield* Effect.addFinalizer(() => Effect.sync(() => bytes.clear()));
		let invalid = false;
		let finished = false;
		const emit = (event: Plugin.Notice) => {
			if (finished || signal.aborted) return;
			if (!isNotice(event)) {
				invalid = true;
				return;
			}
			log.notify({ kind: event.kind, message: event.message, registration });
		};
		const stage = (id: string, value: Uint8Array) => {
			if (finished || signal.aborted) return;
			if (!id || bytes.has(id) || !(value instanceof Uint8Array)) {
				invalid = true;
				return;
			}
			bytes.set(id, new Uint8Array(value));
		};
		const mode = dryRun ? ({ mode: "plan" } as const) : ({ mode: "bundle", stage } as const);
		const abort = () => controller.abort();
		const result = yield* Effect.suspend(() =>
			consume(
				prepare({ ...inputs, ...mode, signal, registration, requests, emit }),
				emit,
				abort,
			),
		).pipe(
			Effect.onError(() => Effect.sync(abort)),
			Effect.catchDefect(() =>
				Effect.fail(new BundleError({ code: "manager", registration })),
			),
			Effect.mapError(() => new BundleError({ code: "manager", registration })),
		);
		finished = true;
		if (invalid) return yield* Effect.fail(new BundleError({ code: "manager", registration }));
		const inventory = yield* Effect.try({
			try: () => validate(result, registration, requests, bytes, dryRun),
			catch: () => new BundleError({ code: "inventory", registration }),
		});
		const { guide } = inventory;
		if (!guide) return { inventory, bytes };
		return {
			inventory: {
				...inventory,
				guide: {
					contents: log.markdown(guide.contents),
					instructions: log.markdown(guide.instructions),
				},
			},
			bytes,
		};
	});
