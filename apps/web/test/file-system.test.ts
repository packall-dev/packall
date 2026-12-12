/**
 * The bridge between the engine's filesystem and the terminal's.
 *
 * Two things are worth guarding and neither is obvious from the types.
 *
 * **Relative paths.** `--out` defaults to `.`, and a `Flag.Directory` default
 * short-circuits the primitive, so it is never resolved — `bundleResolved`
 * writes `ms-2.1.3.tgz` with no directory at all. On Node that lands in the
 * process's working directory; `IFileSystem` has no working directory, so
 * without resolving here the archive goes somewhere `ls` cannot see, `download`
 * cannot find, and the summary reports a path that does not exist. It looks
 * like a successful run that produced nothing.
 *
 * **Which writes are artifacts.** Everything a bundle run writes passes through
 * twice — once into a staging tree, once into the finished archive — and only
 * the second is something to offer somebody. The staging directories are the
 * ones this layer handed out, so the distinction is exact rather than a guess
 * from the shape of a path.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Scope from "effect/Scope";
import { InMemoryFs } from "just-bash/browser";
import { describe, expect, it } from "vitest";

import { fullGuidance, layerFileSystem } from "../src/lib/browser/file-system";

const HOME = "/home/user";

type Harness = {
	readonly backing: InMemoryFs;
	readonly written: Array<string>;
	readonly run: <A>(
		use: (
			fileSystem: FileSystem.FileSystem,
		) => Effect.Effect<A, unknown, FileSystem.FileSystem | Scope.Scope>,
	) => Promise<A>;
};

const harness = (cwd = HOME): Harness => {
	const backing = new InMemoryFs();
	const written: Array<string> = [];

	return {
		backing,
		written,
		run: (use) =>
			Effect.runPromise(
				Effect.gen(function* () {
					const fileSystem = yield* FileSystem.FileSystem;
					return yield* use(fileSystem);
				}).pipe(
					Effect.provide(
						layerFileSystem(backing, { cwd, onWrite: (path) => written.push(path) }),
					),
					Effect.scoped,
					Effect.orDie,
				),
			),
	};
};

describe("relative paths", () => {
	it("resolve against the shell's working directory, not the filesystem root", async () => {
		const { backing, run } = harness();

		await run((fileSystem) => fileSystem.writeFileString("ms-2.1.3.tgz", "tarball"));

		expect(await backing.exists(`${HOME}/ms-2.1.3.tgz`)).toBe(true);
		expect(await backing.readdir(HOME)).toEqual(["ms-2.1.3.tgz"]);
	});

	it("resolve the `.` that `--out` defaults to", async () => {
		const { backing, run } = harness();

		await run((fileSystem) => fileSystem.writeFileString("./bundle.tgz", "tarball"));

		expect(await backing.exists(`${HOME}/bundle.tgz`)).toBe(true);
	});

	it("follow `cd`, because the directory is read per run", async () => {
		const { backing, run } = harness("/tmp/elsewhere");

		await run((fileSystem) =>
			Effect.gen(function* () {
				yield* fileSystem.makeDirectory("/tmp/elsewhere", { recursive: true });
				yield* fileSystem.writeFileString("bundle.tgz", "tarball");
			}),
		);

		expect(await backing.exists("/tmp/elsewhere/bundle.tgz")).toBe(true);
	});

	it("leave an absolute path alone", async () => {
		const { backing, run } = harness();

		await run((fileSystem) =>
			Effect.gen(function* () {
				yield* fileSystem.makeDirectory("/elsewhere", { recursive: true });
				yield* fileSystem.writeFileString("/elsewhere/bundle.tgz", "tarball");
			}),
		);

		expect(await backing.exists("/elsewhere/bundle.tgz")).toBe(true);
	});
});

describe("what is reported as an artifact", () => {
	it("is the resolved path, which is the one a download can use", async () => {
		const { written, run } = harness();

		await run((fileSystem) => fileSystem.writeFileString("bundle.tgz", "tarball"));

		expect(written).toEqual([`${HOME}/bundle.tgz`]);
	});

	it("covers copies and links, which is how `linkOrCopy` stages an archive", async () => {
		const { written, run } = harness();

		await run((fileSystem) =>
			Effect.gen(function* () {
				yield* fileSystem.writeFileString("source.tgz", "tarball");
				yield* fileSystem.copyFile("source.tgz", "copy.tgz");
			}),
		);

		expect(written).toEqual([`${HOME}/source.tgz`, `${HOME}/copy.tgz`]);
	});

	/**
	 * `--layout dir` and `--layout flat` both finish with a recursive copy out of
	 * staging, and it used to fail there: the method was not implemented, so it
	 * answered `NotFound` and the run reported "could not write output tree"
	 * having already downloaded everything.
	 */
	it("records every file a recursive copy lands, not the directory", async () => {
		const { backing, written, run } = harness();

		await run((fileSystem) =>
			Effect.gen(function* () {
				const staging = yield* fileSystem.makeTempDirectoryScoped({
					prefix: "packall-",
				});
				yield* fileSystem.writeFileString(
					`${staging}/lodash/-/lodash-4.17.21.tgz`,
					"tarball",
				);
				yield* fileSystem.writeFileString(`${staging}/bundle-manifest.json`, "{}");
				yield* fileSystem.copy(staging, "out");
			}),
		);

		// The staging writes are absent and the copied files are present
		// one by one, which is what the download list needs.
		expect(written.toSorted()).toEqual([
			`${HOME}/out/bundle-manifest.json`,
			`${HOME}/out/lodash/-/lodash-4.17.21.tgz`,
		]);

		expect(await backing.exists(`${HOME}/out/lodash/-/lodash-4.17.21.tgz`)).toBe(true);
	});

	// `flat` puts every tarball at the top level, so the copy is one level deep
	// and the names carry an `@`.
	it("lands a flat tree, scoped names included", async () => {
		const { backing, written, run } = harness();

		await run((fileSystem) =>
			Effect.gen(function* () {
				const staging = yield* fileSystem.makeTempDirectoryScoped({
					prefix: "packall-",
				});
				yield* fileSystem.writeFileString(`${staging}/@types-node@20.0.0.tgz`, "tarball");
				yield* fileSystem.writeFileString(`${staging}/node@20.0.0.tgz`, "tarball");
				yield* fileSystem.copy(staging, "out");
			}),
		);

		expect((await backing.readdir(`${HOME}/out`)).toSorted()).toEqual([
			"@types-node@20.0.0.tgz",
			"node@20.0.0.tgz",
		]);
		expect(written).toHaveLength(2);
	});

	/**
	 * `--out` defaults to `.`, which already holds whatever the user put there.
	 * Walking the destination to find what a copy landed offers those files back
	 * as artifacts this run produced — a `package.json` somebody was bundling
	 * *from*, listed as something the bundle wrote.
	 */
	it("does not claim files that were already in the output directory", async () => {
		const { backing, written, run } = harness();

		await backing.writeFile(`${HOME}/package.json`, "{}");

		await run((fileSystem) =>
			Effect.gen(function* () {
				const staging = yield* fileSystem.makeTempDirectoryScoped({
					prefix: "packall-",
				});
				yield* fileSystem.writeFileString(`${staging}/is-odd@3.0.1.tgz`, "tarball");
				yield* fileSystem.copy(staging, ".");
			}),
		);

		expect(written).toEqual([`${HOME}/is-odd@3.0.1.tgz`]);
	});

	it("excludes anything written into a staging tree", async () => {
		const { written, run } = harness();

		await run((fileSystem) =>
			Effect.gen(function* () {
				const staging = yield* fileSystem.makeTempDirectoryScoped({ prefix: "packall-" });
				yield* fileSystem.writeFileString(`${staging}/ms/package.tgz`, "staged");
				yield* fileSystem.writeFileString("bundle.tgz", "tarball");
			}),
		);

		expect(written).toEqual([`${HOME}/bundle.tgz`]);
	});

	it("removes the staging tree when the scope closes", async () => {
		const { backing, run } = harness();

		const staging = await run((fileSystem) =>
			fileSystem.makeTempDirectoryScoped({ prefix: "packall-" }),
		);

		expect(await backing.exists(staging)).toBe(false);
	});
});

/**
 * Running out of room, which is the one filesystem error a page has that a
 * workstation does not.
 */
describe("the ceiling", () => {
	/** A filesystem of `capacity` bytes, with what the layer reports about it. */
	const ceiling = (capacity: number) => {
		const backing = new InMemoryFs(undefined, { maxTotalBytes: capacity });
		let fullCount = 0;
		const layer = layerFileSystem(backing, {
			cwd: HOME,
			capacityBytes: capacity,
			onFull: () => (fullCount += 1),
		});

		const fail = (
			use: (
				fileSystem: FileSystem.FileSystem,
			) => Effect.Effect<unknown, unknown, FileSystem.FileSystem | Scope.Scope>,
		) =>
			Effect.runPromise(
				Effect.gen(function* () {
					return yield* use(yield* FileSystem.FileSystem);
				}).pipe(Effect.provide(layer), Effect.scoped, Effect.flip),
			);

		return { backing, layer, fail, fullCount: () => fullCount };
	};

	it("reports a full filesystem without naming the implementation", async () => {
		const { fail, fullCount } = ceiling(16);

		const failure = await fail((fileSystem) =>
			fileSystem.writeFileString("bundle.tgz", "x".repeat(64)),
		);

		expect.soft(String(failure)).not.toContain("ENOSPC");
		expect.soft(String(failure)).toContain("this tab's 16 B filesystem is full");
		expect.soft(fullCount()).toBe(1);
	});

	it("stops a download once a second copy of the downloads could not fit", async () => {
		const { backing, fail, fullCount } = ceiling(100);
		let staging = "";

		const failure = await fail((fileSystem) =>
			Effect.gen(function* () {
				staging = yield* fileSystem.makeTempDirectoryScoped({ prefix: "packall-" });
				yield* fileSystem.writeFile(`${staging}/a.tgz`, new Uint8Array(40));
				yield* fileSystem.writeFile(`${staging}/b.tgz`, new Uint8Array(20));
			}),
		);

		// 60 bytes would have fitted once, but not alongside the copy every
		// layout writes before staging is released.
		expect.soft(String(failure)).toContain("this run has downloaded 40 B");
		expect.soft(fullCount()).toBe(1);
		expect.soft(await backing.exists(`${staging}/b.tgz`)).toBe(false);
	});

	it("lets a run finish when the downloads fit twice", async () => {
		const { backing, layer, fullCount } = ceiling(100);

		await Effect.runPromise(
			Effect.gen(function* () {
				const fileSystem = yield* FileSystem.FileSystem;
				const staging = yield* fileSystem.makeTempDirectoryScoped({ prefix: "packall-" });
				yield* fileSystem.writeFile(`${staging}/a.tgz`, new Uint8Array(50));
				yield* fileSystem.copy(staging, "out");
			}).pipe(Effect.provide(layer), Effect.scoped),
		);

		expect.soft(await backing.exists(`${HOME}/out/a.tgz`)).toBe(true);
		expect.soft(fullCount()).toBe(0);
	});
});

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
