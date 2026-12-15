import { NodePath } from "@effect/platform-node";
import { CliError } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { describe, expect, it } from "vitest";

import {
	AuthenticationError,
	InvalidSpecError,
	OutputError,
	OutputProblem,
	PackageNotFoundError,
	RegistryResponseError,
	RegistryUnreachableError,
} from "@packall/core";
import { describeFailure, exitCodeOf, failureDocument } from "../../src/cli/failure.js";
import {
	ExperimentalNotEnabledError,
	UnknownExperimentalError,
} from "../../src/cli/input/experimental.js";
import { InputError } from "../../src/cli/input/input-error.js";
import { jsonRequested } from "../../src/cli/presenter.js";
import type { Tty } from "../../src/cli/tty.js";

const path = Effect.runSync(
	Effect.provide(
		Effect.gen(function* () {
			return yield* Path.Path;
		}),
		NodePath.layer,
	),
);
const cwd = path.resolve("/work");

const tty: Tty.Service = {
	isInteractive: false,
	canPrompt: false,
	platform: "test",
	columns: 80,
	write: () => {},
	writeOut: () => {},
	exit: () => {},
	cwd,
	path,
};

describe("describeFailure", () => {
	it("masks overlapping registry queries without dropping the next registry", () => {
		const registry = "https://mirror.example/?name=a b";
		const error = new PackageNotFoundError("missing", registry, [
			registry + "&token=FAKE_QUERY",
		]);
		const failure = describeFailure(error, tty);
		expect(failure.message).toBe(
			'Package "missing" was not found on any of https://mirror.example/?<redacted>, https://mirror.example/?<redacted>',
		);
		expect(error.registry).toBe(registry);
	});

	it("keeps the diagnosis after a URL with a spaced fragment", () => {
		const url = "https://mirror.example/simple/#a b FAKE_FRAGMENT";
		const shown = "https://mirror.example/simple/#<redacted>";
		expect(describeFailure(new RegistryResponseError(url, "HTTP 500"), tty)).toMatchObject({
			context: { url: shown },
			message: `Unexpected response from ${shown}: HTTP 500`,
		});
		expect(describeFailure(new RegistryUnreachableError(url, "reset"), tty)).toMatchObject({
			context: { registry: shown },
			message: expect.stringContaining(`Cannot reach registry ${shown}: reset.`),
		});
	});

	it("masks spaced credentials and queries in the whole spec failure", () => {
		const raw =
			"pypi:demo @ https://first last:FAKE_TOKEN@files.example/a.whl?name=x y&FAKE_QUERY";
		const failure = describeFailure(
			new InvalidSpecError(raw, '"https://FAKE_TOKEN" is invalid'),
			tty,
		);
		expect(failure.context).toEqual({
			spec: "pypi:demo @ https://<redacted>@files.example/a.whl?<redacted>",
		});
		expect(failureDocument(failure, [])).not.toContain("FAKE_");
	});

	it.each([
		[new InputError("Nothing to bundle."), { code: "input_invalid", context: {} }],
		[
			new ExperimentalNotEnabledError(["pypi"], "PyPI is experimental"),
			{ code: "experimental_not_enabled", context: { features: ["pypi"] } },
		],
		[
			new UnknownExperimentalError(["pypy"], "Unrecognised --experimental value(s): pypy"),
			{ code: "invalid_value", context: { flag: "--experimental" } },
		],
		[
			new InvalidSpecError("pypi:@@@", "it names no project"),
			{ code: "invalid_spec", context: { spec: "pypi:@@@" } },
		],
		[
			new PackageNotFoundError("missing", "https://user:pw@npm.example/", []),
			{
				code: "package_not_found",
				context: { name: "missing", registry: "https://<redacted>@npm.example/" },
			},
		],
		[
			new AuthenticationError("https://npm.example/?token=abc", 401),
			{
				code: "authentication_failed",
				context: { registry: "https://npm.example/?<redacted>", status: 401 },
			},
		],
		[
			new OutputError(path.join(cwd, "out"), "would overwrite", {
				problem: OutputProblem.Exists,
				existing: ["ms@1.0.0.tgz"],
			}),
			{ code: "output_exists", context: { path: "./out", files: ["ms@1.0.0.tgz"] } },
		],
		[
			new OutputError(path.join(cwd, "out"), "two packages want the same file name", {
				problem: OutputProblem.NameConflict,
			}),
			{ code: "output_name_conflict", context: { path: "./out" } },
		],
		[
			new OutputError(path.join(cwd, "out"), "could not write tarball"),
			{ code: "output_failed", context: { path: "./out" } },
		],
		[
			new CliError.UnrecognizedOption({ option: "--bogus", suggestions: [] }),
			{ code: "unknown_flag", context: { flag: "--bogus" } },
		],
		[
			new CliError.InvalidValue({
				option: "layout",
				value: "nonsense",
				expected: "per-spec",
				kind: "flag",
			}),
			{ code: "invalid_value", context: { flag: "layout" } },
		],
		[new Error("boom"), { code: "internal", context: {} }],
	])("names %s by a stable code and allow-listed context", (error, expected) => {
		expect(describeFailure(error, tty)).toMatchObject(expected);
	});

	it("redacts every URL in the message", () => {
		const failure = describeFailure(
			new Error("Cannot reach https://user:FAKE_TOKEN@npm.example/?q=FAKE_QUERY."),
			tty,
		);
		expect
			.soft(failure.message)
			.toBe("Cannot reach https://<redacted>@npm.example/?<redacted>.");
	});
});

describe("exitCodeOf", () => {
	const refused = new CliError.UnrecognizedOption({ option: "--bogus", suggestions: [] });

	it.each([
		["the help alone", new CliError.ShowHelp({ commandPath: ["packall"], errors: [] }), 0],
		[
			"a refused flag",
			new CliError.ShowHelp({ commandPath: ["packall"], errors: [refused] }),
			2,
		],
		["input that names nothing", new InputError("Nothing to bundle."), 2],
		["a spec that does not parse", new InvalidSpecError("pypi:@@@", "it names no project"), 2],
		[
			"a run --experimental did not enable",
			new ExperimentalNotEnabledError(["pypi"], "PyPI is experimental"),
			2,
		],
		[
			"a name --experimental-strict refuses",
			new UnknownExperimentalError(["pypy"], "Unrecognised --experimental value(s): pypy"),
			2,
		],
		[
			"a package the registry lacks",
			new PackageNotFoundError("missing", "https://npm.example/", []),
			1,
		],
		["anything else", new Error("boom"), 1],
	])("is the exit code of %s", (_, error, code) => {
		expect(exitCodeOf(error)).toBe(code);
	});
});

describe("failureDocument", () => {
	it("is one line holding the failure and the redacted warnings, each once", () => {
		const document = failureDocument(
			{ code: "input_invalid", message: "Nothing to bundle.\n  Pass one.", context: {} },
			["a warning", "a warning", "see https://u:p@x.example/"],
		);

		expect.soft(document.includes("\n")).toBe(false);
		expect.soft(JSON.parse(document)).toEqual({
			ok: false,
			error: {
				code: "input_invalid",
				message: "Nothing to bundle.\n  Pass one.",
				context: {},
			},
			warnings: ["a warning", "see https://<redacted>@x.example/"],
		});
	});
});

describe("jsonRequested", () => {
	it.each([
		[["ms", "--json"], true],
		[["ms"], false],
		[["ms", "--json=true"], true],
		[["ms", "--json=false"], false],
		[["ms", "--json", "false", "--layout", "nonsense"], false],
		[["ms", "--json", "no"], false],
		[["ms", "--json", "true"], true],
		[["--json", "ms"], true],
		[["ms", "--json", "--no-json"], false],
		[["ms", "--", "--json"], false],
	])("reads %j as %s", (args, requested) => {
		expect(jsonRequested(args)).toBe(requested);
	});
});
