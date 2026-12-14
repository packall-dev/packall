import { readdir } from "node:fs/promises";

import * as Effect from "effect/Effect";
import { describe, expect, it, vi } from "vitest";

import type { Inventory } from "@packall/core";
import type { Host } from "@packall/host";
import { dry, inventory, managerHost, storage, temp } from "./execution-fixtures.js";
import type { Input } from "./execution-fixtures.js";

describe("host.bundle cancellation", () => {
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
