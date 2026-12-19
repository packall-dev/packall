import { createMemoryHistory } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import type { CommandState } from "../src/features/runner/command";
import { defaultValues, toDisplay } from "../src/features/runner/command";
import { addressWriteFor, onTraversal } from "../src/features/runner/history";
import { fromSearch, keepWithheld } from "../src/features/runner/share";

/** A history at the last of `entries`, and every command restored from it since. */
const follow = (entries: Array<string>) => {
	const history = createMemoryHistory({ initialEntries: entries });
	const restored: Array<string> = [];
	const stop = onTraversal(history, (command) => restored.push(toDisplay(command)));

	return { history, restored, stop };
};

describe("following Back and Forward", () => {
	it("restores the command of each entry it lands on", () => {
		const { history, restored, stop } = follow([
			"/run/configure?npm:retries=9&retries=2",
			"/run?spec=ms@2.1.3&spec=lodash&retries=2&no-config",
		]);

		history.back();
		history.forward();
		stop();
		history.back();

		expect(restored).toEqual([
			"packall --retries 2",
			"packall ms@2.1.3 lodash --no-config --retries 2",
		]);
	});

	it("ignores the entries the runner writes itself", () => {
		const { history, restored } = follow(["/run"]);

		history.push("/run?retries=2");
		history.replace("/run?retries=3");

		expect(restored).toEqual([]);
	});

	it.each(["/", "/docs/guides/ci?retries=2", "/running?retries=2"])(
		"leaves the command alone on the way to %s",
		(path) => {
			const { history, restored } = follow([path, "/run?retries=3"]);

			history.back();

			expect(restored).toEqual([]);
		},
	);
});

describe("addressWriteFor", () => {
	const registry = ["https://npm.example.test"];
	const withRegistry = { specs: [], values: { ...defaultValues, retries: 2, registry } };

	it.each<[string, string, CommandState, "push" | "replace" | undefined]>([
		["the same command", "?retries=2", fromSearch({ retries: "2" }), undefined],
		["a withheld flag", "?retries=2", withRegistry, undefined],
		["another command", "?retries=2", fromSearch({ retries: "3" }), "push"],
		["an empty command", "?retries=2", fromSearch({}), "push"],
		["an unknown parameter", "?retries=2&bogus=1", fromSearch({ retries: "2" }), "replace"],
		["a registry in the address", `?registry=${registry[0]}`, fromSearch({}), "replace"],
		["an older spelling", "?file=a.json", fromSearch({ "npm:file": "a.json" }), "replace"],
	])("handles %s", (_, search, state, expected) => {
		const { history } = follow([`/run${search}`]);

		expect(addressWriteFor(history, state)).toBe(expected);
	});
});

it("keeps only withheld values when the address changes", () => {
	const registry = ["https://npm.example.test"];
	const current: CommandState = {
		specs: ["react"],
		values: { ...defaultValues, registry, registryFallback: true, dryRun: true },
	};
	const { specs, values } = keepWithheld(fromSearch({ spec: "ms", retries: "2" }), current);

	expect.soft(specs).toEqual(["ms"]);
	expect.soft(values).toEqual({
		...defaultValues,
		registry,
		registryFallback: true,
		retries: 2,
	});
});
