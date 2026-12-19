import { describe, expect, it } from "vitest";

import { resolveModes } from "../../src/cli/modes.js";

const tty = { canPrompt: true, isInteractive: true, stdoutIsTerminal: true, columns: 100 };
const flags = { yes: false, json: false, dryRun: false };

describe("terminal modes", () => {
	it.each([
		["CI", { env: { CI: "true" } }],
		["redirected stdin", { canPrompt: false }],
		["redirected stderr", { isInteractive: false }],
	])("does not ask or redraw with %s", (_, host) => {
		expect(resolveModes(flags, { ...tty, ...host }).capabilities).toMatchObject({
			canPrompt: false,
			canAnimate: false,
		});
	});

	it("can still ask on stderr when stdout is piped", () => {
		expect(resolveModes(flags, { ...tty, stdoutIsTerminal: false })).toMatchObject({
			colorHelp: false,
			capabilities: { canPrompt: true, canAnimate: true },
		});
	});

	it.each([{ columns: 20 }, { env: { TERM: "dumb" } }])(
		"can ask without redraws on %j",
		(host) => {
			expect(resolveModes(flags, { ...tty, ...host }).capabilities).toMatchObject({
				canPrompt: true,
				canAnimate: false,
			});
		},
	);

	it.each([
		["a narrow terminal", {}, { columns: 20 }, true],
		["TERM=dumb", {}, { env: { TERM: "dumb" } }, false],
		["--accessible", { accessible: true }, {}, false],
		["--dry-run", { dryRun: true }, {}, false],
		["redirected stdin", {}, { canPrompt: false }, false],
	])("decides whether the wizard can open with %s", (_, given, host, expected) => {
		expect(resolveModes({ ...flags, ...given }, { ...tty, ...host }).canWizard).toBe(expected);
	});

	it("honors NO_COLOR independently of motion", () => {
		expect(
			resolveModes(flags, { ...tty, env: { NO_COLOR: "1", FORCE_COLOR: "1" } }).capabilities,
		).toEqual({
			canPrompt: true,
			canAnimate: true,
			canColor: false,
		});
	});
});
