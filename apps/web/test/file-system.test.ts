/**
 * Two behaviours the types do not show.
 *
 * **Relative paths.** `--out` defaults to `.`, and a `Flag.Directory` default is never resolved, so
 * `bundleResolved` writes `ms-2.1.3.tgz` with no directory. `IFileSystem` has no working directory.
 * Unless the layer resolves the path, the archive goes where `ls` and `download` cannot find it,
 * and the run still reports success.
 *
 * **Which writes are artifacts.** A bundle is written once into a staging tree and once into the
 * finished archive, and only the second is an artifact.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Scope from "effect/Scope";
import { InMemoryFs } from "just-bash/browser";
import { describe, expect, it, vi } from "vitest";

import { layerFileSystem } from "../src/lib/browser/file-system";

vi.mock("@packall/host/cli", () => {
	throw new Error("Loading the browser filesystem must not load the CLI");
});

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

	/** `--layout dir` and `--layout flat` finish with a recursive copy out of staging. */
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

		expect(written.toSorted()).toEqual([
			`${HOME}/out/bundle-manifest.json`,
			`${HOME}/out/lodash/-/lodash-4.17.21.tgz`,
		]);

		expect(await backing.exists(`${HOME}/out/lodash/-/lodash-4.17.21.tgz`)).toBe(true);
	});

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
	 * `--out` defaults to `.`, which already holds the user's files. Walking the destination would
	 * list those files as artifacts of the run.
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

describe("the ceiling", () => {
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

		// 60 bytes would fit once, but not beside the copy every layout writes before staging is
		// released.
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

it("stages a private config beside its destination and recognizes hard links", async () => {
	const { run, written } = harness();
	await run((fs) =>
		Effect.gen(function* () {
			const directory = yield* fs.makeTempDirectoryScoped({
				directory: "project",
				prefix: ".packall-",
			});
			expect(directory).toMatch(/^\/home\/user\/project\/\.packall-/);
			const path = directory + "/config.json";
			yield* fs.writeFileString(path, "{}", { mode: 0o600 });
			yield* fs.link(path, "project/team.json");
			const saved = yield* fs.stat("project/team.json");
			expect(saved.mode & 0o777).toBe(0o600);
			expect(saved.ino._tag).toBe("Some");
			expect((yield* fs.stat(path)).ino).toEqual(saved.ino);
		}),
	);
	expect(written).toEqual([HOME + "/project/team.json"]);
});
