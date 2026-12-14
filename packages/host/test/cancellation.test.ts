import { readdir } from "node:fs/promises";

import * as Effect from "effect/Effect";
import { describe, expect, it, vi } from "vitest";

import type { Inventory } from "@packall/core";
import { Host } from "@packall/host";
import { Plugin } from "@packall/plugin";
import {
	details,
	toolVersion,
	dry,
	engine,
	inventory,
	managerHost,
	storage,
	temp,
} from "./execution-fixtures.js";
import type { Input } from "./execution-fixtures.js";

describe("host.bundle cancellation", () => {
	it("contains private defects from interrupted registry cleanup", async () => {
		const controller = new AbortController();
		const events: Host.BundleEvent[] = [];
		const released = vi.fn<() => void>();
		const plugin = Plugin.make({
			...details,
			rules: engine().rules,
			registry: () =>
				Effect.andThen(
					Effect.sync(() => controller.abort()),
					Effect.never,
				).pipe(
					Effect.ensuring(
						Effect.andThen(
							Effect.sync(released),
							Effect.die(new Error("private-registry")),
						),
					),
				),
		});
		const host = Host.make({ toolVersion, default: "app", plugins: [["app", plugin]] });
		const run = host.bundle({ ...dry, onEvent: (event) => events.push(event) });
		const result = Effect.runPromise(run, { signal: controller.signal });
		await expect(result).rejects.toThrow(/interrupt/i);
		await expect(result).rejects.not.toThrow(/private-registry/);
		expect(released).toHaveBeenCalledOnce();
		expect(events.at(-1)).toEqual({ kind: "cancelled" });
		expect(JSON.stringify(events)).not.toContain("private");
	}, 3000);

	it.each(["before", "after"])(
		"observes rejection when progress fires %s the first await",
		async (timing) => {
			const controller = new AbortController();
			const events: Host.BundleEvent[] = [];
			const stopped = vi.fn<() => void>();
			const host = managerHost(async (input) => {
				if (timing === "after") await Promise.resolve();
				input.emit({ kind: "progress", message: "ready" });
				await Promise.resolve();
				if (input.signal.aborted) stopped();
				input.signal.throwIfAborted();
				return inventory(input);
			});
			const run = host.bundle({
				...dry,
				onEvent: (event) => {
					events.push(event);
					if (event.kind === "progress") controller.abort();
				},
			});
			const unhandled = vi.fn<(reason: unknown) => void>();
			process.on("unhandledRejection", unhandled);
			try {
				await expect(Effect.runPromise(run, { signal: controller.signal })).rejects.toThrow(
					/interrupt/i,
				);
				await new Promise<void>((resolve) => setImmediate(resolve));
				expect(unhandled).not.toHaveBeenCalled();
				expect(stopped).toHaveBeenCalledOnce();
				expect(events.map((event) => event.kind)).toEqual(["progress", "cancelled"]);
			} finally {
				process.off("unhandledRejection", unhandled);
			}
		},
		3000,
	);

	it.each([false, true])(
		"contains interrupted scope defects with caller scope %s",
		async (outer) => {
			const controller = new AbortController();
			const events: Host.BundleEvent[] = [];
			const released = vi.fn<() => void>();
			const plugin = Plugin.make({
				...details,
				capabilities: ["plan"],
				prepareBundle: () =>
					Effect.gen(function* () {
						yield* Effect.addFinalizer(() =>
							Effect.andThen(
								Effect.sync(released),
								Effect.die(new Error("private-scope-value")),
							),
						);
						controller.abort();
						return yield* Effect.never;
					}),
			});
			const host = Host.make({ toolVersion, default: "store", plugins: [["store", plugin]] });
			const run = host.bundle({ ...dry, onEvent: (event) => events.push(event) });
			const options = { signal: controller.signal };
			const result = outer
				? Effect.runPromise(Effect.scoped(run), options)
				: // @ts-expect-error JavaScript callers can run an Effect without providing the declared Scope.
					Effect.runPromise(run, options);
			await expect(result).rejects.toThrow(/interrupt/i);
			await expect(result).rejects.not.toThrow(/private-scope-value/);
			expect(released).toHaveBeenCalledOnce();
			expect(events).toEqual([{ kind: "cancelled" }]);
		},
		3000,
	);

	it("finishes a pending next that yields during abort cleanup", async () => {
		const controller = new AbortController();
		const events: Host.BundleEvent[] = [];
		const released = vi.fn<() => void>();
		const host = managerHost(async function* (input) {
			try {
				yield { kind: "progress", message: "ready" };
				await new Promise<void>((resolve) => {
					input.signal.addEventListener("abort", () => resolve(), { once: true });
					controller.abort();
				});
				return inventory(input);
			} finally {
				yield { kind: "warning", message: "private-late" };
				released();
				yield { kind: "progress", message: "private-done" };
			}
		});
		const run = host.bundle({ ...dry, onEvent: (event) => events.push(event) });
		await expect(Effect.runPromise(run, { signal: controller.signal })).rejects.toThrow(
			/interrupt/i,
		);
		expect(released).toHaveBeenCalledOnce();
		expect(events.map((event) => event.kind)).toEqual(["progress", "cancelled"]);
		expect(JSON.stringify(events)).not.toContain("private");
	}, 3000);

	it("reports a rejected promise once without its message or late notices", async () => {
		const events: Host.BundleEvent[] = [];
		let retained: Input | undefined;
		const host = managerHost(async (input) => {
			retained = input;
			input.emit({ kind: "warning", message: "first" });
			throw new Error("private");
		});
		const error = await Effect.runPromise(
			Effect.flip(host.bundle({ ...dry, onEvent: (event) => events.push(event) })),
		);
		retained?.emit({ kind: "progress", message: "late" });
		expect(events).toEqual([
			{ kind: "warning", message: "first", registration: "store" },
			{ kind: "error", error },
		]);
		expect(error.code).toBe("manager");
		expect(JSON.stringify(events)).not.toContain("private");
	});

	it("does no plugin work for a pre-aborted signal", async () => {
		const prepare = vi.fn<(input: Input) => Effect.Effect<Inventory>>((input) =>
			Effect.succeed(inventory(input)),
		);
		const events: Host.BundleEvent[] = [];
		const run = managerHost(prepare).bundle({ ...dry, onEvent: (event) => events.push(event) });
		await expect(Effect.runPromise(run, { signal: AbortSignal.abort() })).rejects.toThrow(
			/interrupt/i,
		);
		expect(prepare).not.toHaveBeenCalled();
		expect(events).toEqual([{ kind: "cancelled" }]);
	});

	it("signals an Effect manager before waiting for its worker in a finalizer", async () => {
		const controller = new AbortController();
		const events: Host.BundleEvent[] = [];
		const stopped = vi.fn<() => void>();
		const host = managerHost((input) => {
			const worker = new Promise<void>((resolve) => {
				input.signal.addEventListener(
					"abort",
					() => {
						stopped();
						resolve();
					},
					{ once: true },
				);
			});
			return Effect.andThen(
				Effect.sync(() => controller.abort()),
				Effect.never,
			).pipe(Effect.ensuring(Effect.promise(() => worker)));
		});
		const run = host.bundle({ ...dry, onEvent: (event) => events.push(event) });
		await expect(Effect.runPromise(run, { signal: controller.signal })).rejects.toThrow(
			/interrupt/i,
		);
		expect(stopped).toHaveBeenCalledOnce();
		expect(events).toEqual([{ kind: "cancelled" }]);
	}, 3000);

	it("discards synchronous Effect results after cancellation from progress", async () => {
		const controller = new AbortController();
		const events: Host.BundleEvent[] = [];
		const host = managerHost((input) =>
			Effect.sync(() => {
				input.emit({ kind: "progress", message: "ready" });
				return inventory(input);
			}),
		);
		const run = host.bundle({
			...dry,
			onEvent: (event) => {
				events.push(event);
				if (event.kind === "progress") controller.abort();
			},
		});
		await expect(Effect.runPromise(run, { signal: controller.signal })).rejects.toThrow(
			/interrupt/i,
		);
		expect(events.map((event) => event.kind)).toEqual(["progress", "cancelled"]);
	});

	it("drains yielding generator cleanup without forwarding its notices", async () => {
		const controller = new AbortController();
		const events: Host.BundleEvent[] = [];
		const released = vi.fn<() => void>();
		const host = managerHost(async function* (input) {
			try {
				yield { kind: "progress", message: "ready" };
				return inventory(input);
			} finally {
				yield { kind: "warning", message: "late" };
				released();
			}
		});
		const run = host.bundle({
			...dry,
			onEvent: (event) => {
				events.push(event);
				if (event.kind === "progress") controller.abort();
			},
		});
		await expect(Effect.runPromise(run, { signal: controller.signal })).rejects.toThrow(
			/interrupt/i,
		);
		expect(released).toHaveBeenCalledOnce();
		expect(events.map((event) => event.kind)).toEqual(["progress", "cancelled"]);
	}, 3000);

	it("contains errors thrown by an Effect finalizer during cancellation", async () => {
		const controller = new AbortController();
		const events: Host.BundleEvent[] = [];
		const host = managerHost(() =>
			Effect.andThen(
				Effect.sync(() => controller.abort()),
				Effect.never,
			).pipe(Effect.ensuring(Effect.die(new Error("private-finalizer")))),
		);
		const run = host.bundle({ ...dry, onEvent: (event) => events.push(event) });
		await expect(Effect.runPromise(run, { signal: controller.signal })).rejects.toThrow(
			/interrupt/i,
		);
		expect(events).toEqual([{ kind: "cancelled" }]);
	}, 3000);

	it("contains errors thrown by generator cleanup during cancellation", async () => {
		const controller = new AbortController();
		const events: Host.BundleEvent[] = [];
		const closed = vi.fn<() => void>(() => {
			throw new Error("private-finalizer");
		});
		const host = managerHost(async function* (input) {
			try {
				yield { kind: "progress", message: "ready" };
				return inventory(input);
			} finally {
				closed();
			}
		});
		const run = host.bundle({
			...dry,
			onEvent: (event) => {
				events.push(event);
				if (event.kind === "progress") controller.abort();
			},
		});
		await expect(Effect.runPromise(run, { signal: controller.signal })).rejects.toThrow(
			/interrupt/i,
		);
		expect(closed).toHaveBeenCalledOnce();
		expect(events.map((event) => event.kind)).toEqual(["progress", "cancelled"]);
		expect(JSON.stringify(events)).not.toContain("private-finalizer");
	}, 3000);

	it("signals a cancelled promise and never hands its bytes to the writer", () =>
		temp(async (outDir) => {
			const controller = new AbortController();
			const events: Host.BundleEvent[] = [];
			const aborted = vi.fn<() => void>();
			const host = managerHost(async (input) => {
				const value = inventory(input);
				await new Promise<void>((resolve) => {
					input.signal.addEventListener(
						"abort",
						() => {
							aborted();
							resolve();
						},
						{ once: true },
					);
					controller.abort();
				});
				return value;
			});
			const run = host
				.bundle({
					specs: ["demo"],
					report: "files",
					outDir,
					onEvent: (event) => events.push(event),
				})
				.pipe(Effect.provide(storage));
			await expect(Effect.runPromise(run, { signal: controller.signal })).rejects.toThrow(
				/interrupt/i,
			);
			expect(aborted).toHaveBeenCalledOnce();
			expect(events).toEqual([{ kind: "cancelled" }]);
			expect(await readdir(outDir)).toEqual([]);
		}));

	it("aborts an in-flight generator, closes it and discards its cancelled result", async () => {
		const controller = new AbortController();
		const events: Host.BundleEvent[] = [];
		const closed = vi.fn<() => void>();
		const host = managerHost(async function* (input) {
			try {
				yield { kind: "progress", message: "ready" };
				await new Promise<void>((resolve) => {
					input.signal.addEventListener("abort", () => resolve(), { once: true });
					controller.abort();
				});
				input.emit({ kind: "warning", message: "late" });
				return inventory(input);
			} finally {
				closed();
			}
		});
		const run = host.bundle({ ...dry, onEvent: (event) => events.push(event) });
		await expect(Effect.runPromise(run, { signal: controller.signal })).rejects.toThrow(
			/interrupt/i,
		);
		expect(closed).toHaveBeenCalledOnce();
		expect(events.map((e) => e.kind)).toEqual(["progress", "cancelled"]);
	});
});
