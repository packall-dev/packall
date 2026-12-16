/**
 * A command, as a link, and back.
 *
 * Two things here are worth a test rather than a look. The **allow-list** is
 * one: `--registry` not travelling is a decision that would be undone silently
 * by a refactor, in both directions — written into a link, or read back out of
 * a hand-edited one. The **round trip** is the other, and it is the whole
 * promise the feature makes: whoever opens the link sees the command that was
 * copied, not one that resembles it.
 */
import { createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import type { CommandState, FlagValues } from "../src/features/runner/command";
import { defaultValues, toArgv, toDisplay } from "../src/features/runner/command";
import { readAttachment } from "../src/features/runner/file-picks";
import { fromSearch, toSearch, toSearchString, validateSearch } from "../src/features/runner/share";
import { parseSearch, stringifySearch, toSearchValues } from "../src/lib/router/search";

const stateOf = (specs: ReadonlyArray<string>, values: Partial<FlagValues> = {}): CommandState => ({
	specs,
	values: { ...defaultValues, ...values },
});

/** A link, all the way back through the parser a browser will hand it to. */
const restore = (state: CommandState) =>
	fromSearch(toSearchValues(parseSearch(toSearchString(state))));

const path = async (name: string) =>
	(await readAttachment({ name, text: async () => "private contents" })).path;

describe("toSearch", () => {
	it("keeps attached paths for every reader, including a filename that is also a lock mode", async () => {
		const state = stateOf([], {
			ecosystem: "pypi",
			config: await path("team settings.json"),
			npmrc: await path(".npmrc"),
			npmFile: await path("package.json"),
			npmLockfile: await path("off"),
			pypiFile: await path("pyproject.toml"),
			pypiLockfile: await path("uv.lock"),
			specFile: [await path("a,b.txt"), await path("more.txt")],
			saveConfig: "result.json",
		});
		expect(restore(state)).toEqual(state);
		expect(toSearchString(state)).not.toContain("private");
		expect(toArgv(restore(state))).toEqual(
			expect.arrayContaining([
				"/home/user/team settings.json",
				"/home/user/.npmrc",
				"/home/user/package.json",
				"/home/user/off",
				"/home/user/pyproject.toml",
				"/home/user/uv.lock",
				"/home/user/a,b.txt",
				"/home/user/more.txt",
				"result.json",
			]),
		);
	});

	it("keeps the distinction between an empty selector list and no override in the URL", () => {
		for (const experimental of [[","], [",,"], []]) {
			expect(restore(stateOf([], { experimental })).values.experimental).toEqual(
				experimental,
			);
		}
	});
	it("is empty for a command nobody has composed yet", () => {
		expect(toSearch(stateOf([]))).toEqual({});
	});

	it("carries only what differs from the default", () => {
		expect(toSearch(stateOf(["react"], { verify: true, dryRun: true }))).toEqual({
			spec: ["react"],
			"dry-run": "",
		});
	});

	it("writes a default-on flag as its negation, the way the command does", () => {
		expect(toSearch(stateOf([], { optional: false }))).toEqual({ "no-optional": "" });
	});

	it("writes the three positions of --force as absent, present and negated", () => {
		expect(toSearch(stateOf([]))["force"]).toBeUndefined();
		expect(toSearch(stateOf([], { force: true }))).toEqual({ force: "" });
		expect(toSearch(stateOf([], { force: false }))).toEqual({ "no-force": "" });
	});

	it("keeps each list occurrence intact through URL encoding and validation", () => {
		const state = stateOf([], {
			platform: ["win32,linux", ",", "darwin"],
			python: ["3.10 3.12", ","],
			experimental: ["https://example.invalid,*", "pypi", ","],
			forceSpec: ["npm:react,pypi:requests", "one two", ","],
		});
		const query = toSearchString(state);
		expect(query).toContain("platform=win32,linux&platform=,&platform=darwin");
		expect(query).toContain("pypi:python=3.10%203.12&pypi:python=,");
		expect(toArgv(fromSearch(validateSearch(parseSearch(query))))).toEqual(toArgv(state));
	});

	it("distinguishes a wildcard inside an occurrence from an independent wildcard", () => {
		const single = stateOf([], { experimental: ["https://example.invalid,*"] });
		const separate = stateOf([], { experimental: ["https://example.invalid", "*"] });
		expect(toSearchString(single)).not.toBe(toSearchString(separate));
		expect(restore(single)).toEqual(single);
		expect(restore(separate)).toEqual(separate);
	});

	it("repeats a file list, one parameter for each path", () => {
		expect(toSearchString(stateOf([], { specFile: ["approved list.txt", "a,b.txt"] }))).toBe(
			"?spec-file=approved%20list.txt&spec-file=a,b.txt",
		);
	});

	it("withholds --registry and --registry-fallback, and nothing else", () => {
		const state = stateOf(["react"], {
			registry: ["https://registry.internal.example/"],
			registryFallback: true,
			npmrc: ".npmrc",
			npmFile: "package.json",
			out: "./bundles",
		});

		expect(toSearch(state)).toEqual({
			spec: ["react"],
			npmrc: ".npmrc",
			file: "package.json",
			out: "./bundles",
		});
	});

	it("reads like the command it composes", () => {
		expect(toSearchString(stateOf(["react@18.2.0", "lodash"], { layout: "single" }))).toBe(
			"?spec=react@18.2.0&spec=lodash&layout=single",
		);
	});
});

// The form keeps specs in one list, written as positional specs. `--spec` is
// the same thing under a name, so it never appears in what the form composes.
describe("--spec", () => {
	const state = stateOf(["react@18.2.0", "lodash"]);

	it("is not in the command a form with specs composes", () => {
		expect(toArgv(state)).toEqual(["react@18.2.0", "lodash"]);
		expect(toDisplay(state)).not.toContain("--spec");
	});

	it("is not in the link either, where the specs stay ?spec=", () => {
		expect(toSearchString(state)).toBe("?spec=react@18.2.0&spec=lodash");
	});

	it("round-trips ?spec= as positional specs", () => {
		const restored = restore(state);
		expect(restored.specs).toEqual(["react@18.2.0", "lodash"]);
		expect(restored.values.spec).toEqual([]);
	});
});

describe("fromSearch", () => {
	it("restores every kind of flag from a link written by hand", () => {
		const state = fromSearch({
			spec: ["react@18.2.0", "lodash"],
			layout: "single",
			"all-versions": "",
			"no-optional": "",
			platform: "win32,linux",
			timeout: "30000",
			out: "./bundles",
		});

		expect(state.specs).toEqual(["react@18.2.0", "lodash"]);
		expect(state.values.layout).toBe("single");
		expect(state.values.allVersions).toBe(true);
		expect(state.values.optional).toBe(false);
		expect(state.values.platform).toEqual(["win32,linux"]);
		expect(state.values.timeout).toBe(30_000);
		expect(state.values.out).toBe("./bundles");
	});

	it("leaves everything the link did not mention at its default", () => {
		expect(fromSearch({ "dry-run": "" }).values).toEqual({ ...defaultValues, dryRun: true });
	});

	it("reads a boolean in the spellings a URL invites, and nothing else", () => {
		expect(fromSearch({ "dry-run": "" }).values.dryRun).toBe(true);
		expect(fromSearch({ "dry-run": "true" }).values.dryRun).toBe(true);
		expect(fromSearch({ "dry-run": "false" }).values.dryRun).toBe(false);
		expect(fromSearch({ "no-dry-run": "" }).values.dryRun).toBe(false);
		expect(fromSearch({ "dry-run": "yes" }).values.dryRun).toBe(false);
	});

	it("does not read a withheld flag back in", () => {
		const { values } = fromSearch({ registry: "https://internal/", "registry-fallback": "" });

		expect.soft(values.registry).toEqual([]);
		expect.soft(values.registryFallback).toBeUndefined();
	});

	it("takes the last of a repeated flag, as a command line does", () => {
		expect(fromSearch({ layout: ["single", "dir"] }).values.layout).toBe("dir");
	});

	it("takes every occurrence of a file list", () => {
		expect
			.soft(fromSearch({ "spec-file": "approved.txt" }).values.specFile)
			.toEqual(["approved.txt"]);
		expect
			.soft(fromSearch({ "spec-file": ["approved list.txt", "a,b.txt"] }).values.specFile)
			.toEqual(["approved list.txt", "a,b.txt"]);
	});
});

describe("a parameter is checked against the flag it names", () => {
	it("refuses a choice the flag does not offer", () => {
		expect(fromSearch({ layout: "sideways" }).values.layout).toBeUndefined();
	});

	it("refuses a number that is not one, or is not whole", () => {
		expect.soft(fromSearch({ timeout: "soon" }).values.timeout).toBe(defaultValues.timeout);
		expect.soft(fromSearch({ timeout: "1.5" }).values.timeout).toBe(defaultValues.timeout);
		expect.soft(fromSearch({ timeout: "" }).values.timeout).toBe(defaultValues.timeout);
		expect.soft(fromSearch({ timeout: " " }).values.timeout).toBe(defaultValues.timeout);
		expect.soft(fromSearch({ timeout: "0x10" }).values.timeout).toBe(defaultValues.timeout);
		expect.soft(fromSearch({ timeout: "1e3" }).values.timeout).toBe(1000);
		expect
			.soft(fromSearch({ concurrency: "" }).values.concurrency)
			.toBe(defaultValues.concurrency);
		expect.soft(fromSearch({ "max-versions": "" }).values.maxVersions).toBeUndefined();
		expect.soft(fromSearch({ retries: "0" }).values.retries).toBe(0);
		expect.soft(fromSearch({ timeout: "30000" }).values.timeout).toBe(30_000);
	});

	it("costs the parameter rather than the command", () => {
		// A hand-edited link is a hand-mistypeable one.
		const state = fromSearch({ layout: "sideways", "dry-run": "" });

		expect(state.values.layout).toBeUndefined();
		expect(state.values.dryRun).toBe(true);
	});
});

describe("validateSearch", () => {
	it("keeps what the flags accept and drops the rest", () => {
		expect(
			validateSearch({
				spec: ["react"],
				layout: "single",
				nonsense: "1",
				registry: "https://internal/",
				"registry-fallback": "",
				timeout: "1.5",
				concurrency: "",
				retries: "0",
			}),
		).toEqual({ spec: ["react"], layout: "single", retries: "0" });
	});

	it("corrects the address bar rather than leaving it lying", () => {
		// `verify` is on by default, so saying so says nothing; qss hands the
		// route a boolean and a number, and neither is what a URL carries.
		expect(validateSearch({ verify: true, timeout: 30_000 })).toEqual({ timeout: "30000" });
	});
});

describe("a link, opened", () => {
	it("leaves comma-separated approvals within the occurrence that supplied them", () => {
		expect(fromSearch({ experimental: ["pypi", "demo:*,other"] }).values.experimental).toEqual([
			"pypi",
			"demo:*,other",
		]);
	});
	it("keeps both input owners, config paths, policy and explicit overrides", () => {
		const state = stateOf([], {
			ecosystem: "pypi",
			npmFile: "package.json",
			npmLockfile: "pnpm",
			pypiFile: "pyproject.toml",
			pypiLockfile: "uv",
			config: "team.json",
			saveConfig: "app/settings.json",
			experimentalPolicy: "deny",
			experimental: ["pypi:*", "*"],
			prod: false,
			peer: true,
			retries: 0,
			timeout: 10000,
		});
		expect(restore(state)).toEqual(state);
		const command = toDisplay(restore(state));
		expect(command).toContain(
			"--npm:file package.json --npm:lockfile pnpm --file pyproject.toml --lockfile uv",
		);
		expect(command).toContain('--experimental "pypi:*" --experimental "*"');
		expect(command).toContain("--no-prod");
		expect(command).toContain("--npm:peer");
		expect(command).toContain("--timeout 10000 --retries 0");
	});
	it("reads flat keys from older links and never shares private registry settings", () => {
		const restored = fromSearch({
			file: "requirements.txt",
			python: "3.10",
			ecosystem: "pypi",
			"no-optional": "",
			"npm:registry": "https://private.invalid",
			"pypi:registry": "hidden",
		});
		expect(restored.values).toMatchObject({
			pypiFile: "requirements.txt",
			python: ["3.10"],
			optional: false,
			registry: [],
		});
		expect(toDisplay(restored)).toContain("--no-npm:optional");
	});
	it("restores the command that was copied", () => {
		const state = stateOf(["react@18.2.0", "@babel/core@^7"], {
			layout: "single",
			platform: ["win32", "linux"],
			optional: false,
			force: false,
			timeout: 30_000,
			out: "./bundles",
			npmFile: "package.json",
			specFile: ["approved list.txt", "a,b.txt"],
			maxVersions: 3,
			allVersions: true,
		});

		expect(toDisplay(restore(state))).toBe(toDisplay(state));
	});

	it("restores a PyPI command, and a flag that does nothing in it", () => {
		const state = stateOf(["requests==2.32.3", "npm:ms@2.1.3"], {
			ecosystem: "pypi",
			layout: "flat",
			python: ["3.12", "3.13"],
			sdist: false,
			platformThreshold: 50,
			optional: false,
		});

		expect.soft(toSearch(state)).toEqual({
			spec: ["requests==2.32.3", "npm:ms@2.1.3"],
			ecosystem: "pypi",
			layout: "flat",
			python: ["3.12", "3.13"],
			"no-sdist": "",
			"platform-threshold": "50",
			"no-npm:optional": "",
		});
		expect.soft(restore(state)).toEqual(state);
	});

	it("restores --experimental and --experimental-strict", () => {
		const state = stateOf(["pypi:requests==2.32.3"], {
			experimental: ["pypi"],
			experimentalStrict: true,
		});

		expect.soft(toSearch(state)).toEqual({
			spec: ["pypi:requests==2.32.3"],
			experimental: "pypi",
			"experimental-strict": "",
		});
		expect.soft(restore(state)).toEqual(state);
		expect
			.soft(toDisplay(restore(state)))
			.toBe('packall "pypi:requests==2.32.3" --experimental pypi --experimental-strict');
	});

	it.each([
		["a PyPI command", stateOf(["requests==2.32.3"], { ecosystem: "pypi", python: ["3.10"] })],
		[
			"a command that bundles no PyPI package",
			stateOf(["react"], { python: ["3.10"], sdist: false }),
		],
	])("restores --python 3.10 in %s, not 3.1", (_name, state) => {
		expect.soft(toSearchString(state)).toContain("python=3.10");
		expect.soft(restore(state)).toEqual(state);
	});

	it("restores a command carrying nothing at all", () => {
		expect(restore(stateOf([]))).toEqual(stateOf([]));
	});
});

/** Where the router lands on `href`, configured as `src/router.tsx` configures it. */
const opened = async (href: string) => {
	const router = createRouter({
		routeTree: createRootRoute({ validateSearch }),
		history: createMemoryHistory({ initialEntries: [href] }),
		parseSearch,
		stringifySearch,
		isServer: true,
	});
	await router.load();

	return router.state.location;
};

describe("a link opened in the router", () => {
	it("restores CLI integers and drops empty or fractional values", async () => {
		const location = await opened("/?timeout=1e3&concurrency=1.0&retries=0&max-versions=&depth=1.5");
		const search = validateSearch(location.search);
		expect.soft(search).toEqual({timeout: "1000", concurrency: "1", retries: "0"});
		expect(toArgv(fromSearch(search))).toEqual(toArgv(stateOf([], {timeout: 1000, concurrency: 1, retries: 0})));
	});

	it.each([
		{ experimental: ["https://example.invalid,*"] },
		{ experimental: ["https://example.invalid", "*"] },
		{ experimental: [","] },
	])("preserves occurrences for $experimental across navigation", async ({ experimental }) => {
		const state = stateOf([], {
			experimental,
			experimentalPolicy: "deny",
			platform: [","],
			python: [","],
		});
		const location = await opened("/" + toSearchString(state));
		expect(toArgv(fromSearch(validateSearch(location.search)))).toEqual(toArgv(state));
		expect(location.searchStr).toBe(toSearchString(state));
	});
	it("keeps --experimental pypi from a link", async () => {
		const search = "?spec=requests&ecosystem=pypi&experimental=pypi";
		const location = await opened(`/${search}`);

		expect.soft(location.search).toMatchObject({ experimental: "pypi" });
		expect.soft(location.searchStr).toBe(search);
	});

	it.each(["?spec=react&python=3.10&no-sdist", "?spec=requests&ecosystem=pypi&python=3.10"])(
		"keeps --python 3.10 from %s",
		async (search) => {
			const location = await opened(`/${search}`);

			expect.soft(location.search).toMatchObject({ python: "3.10" });
			expect.soft(location.searchStr).toBe(search);
		},
	);
});
