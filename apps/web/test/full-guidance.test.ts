import { describe, expect, it } from "vitest";

import { fullGuidance } from "../src/lib/browser/full-guidance";

describe("what a full run is told", () => {
	const guidance = fullGuidance(
		"packall",
		["effect", "@effect/tsgo", "--platform", "win,linux"],
		2e9,
	);
	// oxlint-disable-next-line no-control-regex
	const plain = guidance.replace(/\u001b\[[\d;]*m/g, "");

	it.each([
		"Tab filesystem: 2.0 GB",
		"Download cutoff: about 1.0 GB",
		"usually needs room for its downloads twice over",
		"Bundles from earlier runs take room too",
		"--platform linux-x64,win32-x64",
		"Split into smaller runs",
		"Download each bundle, then delete it",
		"npx @packall/cli effect '@effect/tsgo' --platform 'win,linux'",
	])("names %s, with or without colour", (expected) => {
		expect(plain).toContain(expected);
	});

	it.each([
		["the heading", "\u001b[1;33mOut of room in this tab\u001b[0m"],
		["an action", "\u001b[36mSplit into smaller runs\u001b[0m"],
		["the command", "\u001b[1mnpx @packall/cli effect"],
	])("styles %s", (_part, styled) => {
		expect(guidance).toContain(styled);
	});

	it.each([
		["npmb", "npx --package @packall/npm npmb ms"],
		["pypib", "npx --package @packall/pypi pypib ms"],
		["other", "other ms"],
	])("runs %s locally as %s", (program, expected) => {
		expect(fullGuidance(program, ["ms"], 2e9)).toContain(expected);
	});

	// Copied into a shell, each of these has to arrive as typed: nothing
	// expanded, substituted or split.
	it.each([
		["$HOME", "'$HOME'"],
		["my $project.json", "'my $project.json'"],
		["$(whoami)", "'$(whoami)'"],
		["`whoami`", "'`whoami`'"],
		['a"b', `'a"b'`],
		["a;b|c&d", "'a;b|c&d'"],
		["npm:ms@2", "'npm:ms@2'"],
		["", "''"],
	])("quotes %j literally", (argument, quoted) => {
		expect(fullGuidance("packall", ["--file", argument], 2e9)).toContain(
			`npx @packall/cli --file ${quoted}`,
		);
	});

	it("leaves a registry's credentials out of the command", () => {
		const text = fullGuidance(
			"packall",
			["ms", "--registry", "https://user:FAKE_TOKEN@mirror.example/?token=FAKE_QUERY"],
			2e9,
		);

		expect.soft(text).not.toContain("FAKE_TOKEN");
		expect.soft(text).not.toContain("FAKE_QUERY");
		expect.soft(text).toContain("--registry 'https://<redacted>@mirror.example/?<redacted>'");
	});

	// An apostrophe, PowerShell's typographic single quotes, and anything else
	// outside printable ASCII could end the quoting and start a second command.
	it.each(["it's.json", "a‘b", "a’;Write-Output PROBE;’", "a‚b", "a‛b", "a\nb", "café.json"])(
		"describes the command instead of quoting %j",
		(argument) => {
			const text = fullGuidance("packall", ["--file", argument], 2e9);

			expect.soft(text).not.toContain(argument);
			expect.soft(text).toContain("with the arguments you gave here");
		},
	);
});
