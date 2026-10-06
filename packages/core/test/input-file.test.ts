import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { describe, expect, it } from "vitest";

import { makeEcosystems } from "../src/ecosystem/ecosystems.js";
import { InvalidInputFileError, UnrecognizedInputFileError } from "../src/errors.js";
import { readInputFile } from "../src/input-file.js";
import { FakeEcosystem } from "./fake-ecosystem.js";

const files: Readonly<Record<string, string>> = {
	"deps.fake": "alpha@1.2.3\nbeta",
	"notes.txt": "not a manifest",
};

const fileSystem = FileSystem.layerNoop({
	exists: (path) => Effect.succeed(path in files),
	readFileString: (path) => Effect.succeed(files[path] ?? ""),
});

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
			{ filePath: "deps.fake", content: "alpha@1.2.3\nbeta", options: { importer: "member" } },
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
});
