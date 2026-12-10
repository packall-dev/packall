import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { describe, expect, it } from "vitest";

import { makeEcosystems } from "../src/ecosystem/ecosystems.js";
import { InvalidInputFileError, UnrecognizedInputFileError } from "../src/errors.js";
import { readInputFile } from "../src/input-file.js";
import { FakeEcosystem } from "./fake-ecosystem.js";

/** Reads `-r <path>` lines as includes, and the rest as `FakeEcosystem` does. */
class IncludingEcosystem extends FakeEcosystem {
	override includedFiles(_filePath: string, content: string): ReadonlyArray<string> {
		return content.split("\n").flatMap((line) => /^-r (.+)$/.exec(line)?.[1] ?? []);
	}
}

const files: Readonly<Record<string, string>> = {
	"deps.fake": "alpha@1.2.3\nbeta",
	"notes.txt": "not a manifest",
	"dir/top.txt": "-r more/one.txt\n-r /abs.txt",
	"dir/more/one.txt": "-r ../top.txt\n-r two.txt",
	"dir/more/two.txt": "-r one.txt",
	"/abs.txt": "alpha",
	"dir/broken.txt": "-r gone.txt",
	"dir/self.txt": "-r self.txt",
};

const fileSystem = Layer.merge(
	FileSystem.layerNoop({
		exists: (path) => Effect.succeed(path in files),
		readFileString: (path) => Effect.succeed(files[path] ?? ""),
	}),
	Path.layer,
);

describe("readInputFile", () => {
	const setup = () => {
		const main = new FakeEcosystem("main");
		const other = new FakeEcosystem("other");
		const read = (filePath: string, ecosystems = makeEcosystems(main, [other])) =>
			readInputFile(filePath, ecosystems, { importer: "member" }).pipe(
				Effect.provide(fileSystem),
			);
		return { main, other, read };
	};

	it("hands the content to the default ecosystem's reader, and to no other", async () => {
		const { main, other, read } = setup();
		const result = await Effect.runPromise(read("deps.fake"));

		expect.soft(result.specs.map((spec) => spec.name)).toEqual(["alpha", "beta"]);
		expect.soft(main.files).toEqual([
			{
				filePath: "deps.fake",
				content: "alpha@1.2.3\nbeta",
				options: { importer: "member", included: expect.any(Function) },
			},
		]);
		expect.soft(other.files).toEqual([]);
	});

	it("follows the default when another ecosystem is the default", async () => {
		const { main, other, read } = setup();
		await Effect.runPromise(read("deps.fake", makeEcosystems(other, [main])));

		expect.soft(other.files.map((file) => file.filePath)).toEqual(["deps.fake"]);
		expect.soft(main.files).toEqual([]);
	});

	it("fails with the reader's refusal, and tries no other ecosystem", async () => {
		const { other, read } = setup();
		const error = await Effect.runPromise(read("notes.txt").pipe(Effect.flip));

		expect.soft(error).toBeInstanceOf(UnrecognizedInputFileError);
		expect.soft(other.files).toEqual([]);
	});

	it("fails on a missing file before any reader sees it", async () => {
		const { main, read } = setup();
		const error = await Effect.runPromise(read("absent.fake").pipe(Effect.flip));

		expect.soft(error).toBeInstanceOf(InvalidInputFileError);
		expect.soft(error.message).toContain("file does not exist");
		expect.soft(main.files).toEqual([]);
	});

	it("reads each file an input file includes once, and the reader finds it by the path written", async () => {
		const main = new IncludingEcosystem("main");
		await Effect.runPromise(
			readInputFile("dir/top.txt", makeEcosystems(main, []), {}).pipe(
				Effect.provide(fileSystem),
				Effect.ignore,
			),
		);
		const [read] = main.files;
		const { included } = read?.options ?? {};

		expect.soft(included?.("dir/top.txt", "more/one.txt")).toEqual({
			path: "dir/more/one.txt",
			content: files["dir/more/one.txt"],
		});
		expect.soft(included?.("dir/more/one.txt", "two.txt")?.path).toBe("dir/more/two.txt");
		expect.soft(included?.("dir/top.txt", "/abs.txt")?.content).toBe("alpha");
		expect.soft(included?.("dir/top.txt", "unread.txt")).toBeUndefined();
		expect.soft(included?.("dir/more/one.txt", "../top.txt")?.path).toBe("dir/top.txt");
		expect.soft(main.files.map((file) => file.filePath)).toEqual(["dir/top.txt"]);
	});

	it("finds a file that includes only itself", async () => {
		const main = new IncludingEcosystem("main");
		await Effect.runPromise(
			readInputFile("dir/self.txt", makeEcosystems(main, []), {}).pipe(
				Effect.provide(fileSystem),
				Effect.ignore,
			),
		);

		expect(main.files[0]?.options.included?.("dir/self.txt", "self.txt")?.path).toBe(
			"dir/self.txt",
		);
	});

	it("fails naming an included file that is missing", async () => {
		const main = new IncludingEcosystem("main");
		const error = await Effect.runPromise(
			readInputFile("dir/broken.txt", makeEcosystems(main, []), {}).pipe(
				Effect.provide(fileSystem),
				Effect.flip,
			),
		);

		expect.soft(error).toBeInstanceOf(InvalidInputFileError);
		expect.soft(error.message).toContain("dir/gone.txt: file does not exist");
		expect.soft(main.files).toEqual([]);
	});
});
