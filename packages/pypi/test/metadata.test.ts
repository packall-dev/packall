import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { packTar } from "modern-tar";

import { readCoreMetadata } from "../src/metadata/core-metadata.js";
import { parseRequirement } from "../src/metadata/requirement.js";
import { readPkgInfo } from "../src/metadata/sdist.js";
import type { ByteRange, Slice } from "../src/metadata/zip.js";
import { readZipEntry } from "../src/metadata/zip.js";
import { recorded } from "./fixtures.js";

const WHEEL = "requests-2.32.3-py3-none-any.whl";

describe("parseRequirement", () => {
	it.each([
		["idna<4,>=2.5", { name: "idna", specifier: "<4,>=2.5" }],
		["charset-normalizer <4,>=2", { name: "charset-normalizer", specifier: "<4,>=2" }],
		["Foo.Bar (>=1.0, <2)", { name: "foo-bar", specifier: ">=1.0,<2" }],
		["pytest-randomly ; extra == 'test'", { specifier: "", marker: "extra == 'test'" }],
		[
			"nox[uv]>=2024.3.2 ; extra == 'nox'",
			{ name: "nox", extras: ["uv"], marker: "extra == 'nox'" },
		],
		[
			"pkg @ https://host/pkg.whl ; python_version < '3.10'",
			{ specifier: "", url: "https://host/pkg.whl", marker: "python_version < '3.10'" },
		],
		["pkg @ https://host/a;b.whl", { url: "https://host/a;b.whl", marker: undefined }],
	])("reads %j", (line, parts) => {
		expect(parseRequirement(line)).toMatchObject(parts);
	});

	it.each(["", "-bad", "pkg @"])("refuses %j", (line) => {
		expect(parseRequirement(line)).toBeUndefined();
	});
});

/** A core metadata file at `version`, or with none, with `fields` in its header and a body that names a dependency. */
const metadata = (version: string | undefined, ...fields: ReadonlyArray<string>) =>
	[
		...(version === undefined ? [] : [`Metadata-Version: ${version}`]),
		"Name: demo",
		...fields,
		"",
		"Requires-Dist: in-the-body",
	].join("\n");

describe("readCoreMetadata", () => {
	it("reads every Requires-Dist of the header, a continued line included, and stops at the body", () => {
		const read = readCoreMetadata(
			metadata("2.1", "Requires-Dist: idna", "Requires-Dist: urllib3", "  <3"),
			"wheel",
		);

		expect(
			read._tag === "Read" && read.edges.map((edge) => [edge.name, edge.requirement]),
		).toEqual([
			["idna", ""],
			["urllib3", "<3"],
		]);
	});

	it("marks an edge with a marker optional, and one without required", () => {
		const read = readCoreMetadata(
			metadata("2.1", "Requires-Dist: idna", "Requires-Dist: cffi; os_name == 'nt'"),
			"wheel",
		);

		expect(read._tag === "Read" && read.edges.map((edge) => edge.optional)).toEqual([
			false,
			true,
		]);
	});

	it.each([
		["2.1", [], "its PKG-INFO is Metadata-Version 2.1, whose dependencies a build may change"],
		["2.2", ["Dynamic: Requires-Dist"], "its PKG-INFO leaves Requires-Dist to the build"],
		[
			undefined,
			[],
			"its PKG-INFO is Metadata-Version (none), whose dependencies a build may change",
		],
	])("cannot say for an sdist at %s with %j", (version, fields, reason) => {
		expect(readCoreMetadata(metadata(version, ...fields), "sdist")).toEqual({
			_tag: "Unknown",
			reason,
		});
	});

	it("drops the control characters a value holds, which would reach the terminal", () => {
		const read = readCoreMetadata(metadata("1.0\u001b]8;;https://example.com\u0007"), "sdist");

		expect(read).toEqual({
			_tag: "Unknown",
			reason: "its PKG-INFO is Metadata-Version 1.0]8;;https://example.com, whose dependencies a build may change",
		});
	});

	it("gives a direct reference's edge its URL as the requirement", () => {
		const read = readCoreMetadata(
			metadata("2.1", "Requires-Dist: pkg @ https://host/pkg.whl"),
			"wheel",
		);

		expect(read).toMatchObject({
			_tag: "Read",
			edges: [{ name: "pkg", requirement: "https://host/pkg.whl" }],
		});
	});

	it.each(["2.2", "2.4", "3.0"])("reads an sdist at %s", (version) => {
		expect(readCoreMetadata(metadata(version, "Dynamic: Summary"), "sdist")._tag).toBe("Read");
	});
});

const isMetadata = (name: string) => name === "requests-2.32.3.dist-info/METADATA";

/** Serves `bytes` as a server honouring `Range` would, logging each range asked for. */
const serving = (bytes: Uint8Array<ArrayBuffer>) => {
	const asked: Array<ByteRange> = [];
	const read = (range: ByteRange) => {
		asked.push(range);
		const start =
			range._tag === "Suffix" ? Math.max(0, bytes.length - range.length) : range.start;
		const end = range._tag === "Suffix" ? bytes.length - 1 : range.end;
		return Effect.succeed<Slice>({ offset: start, bytes: bytes.slice(start, end + 1) });
	};
	return { read, asked };
};

describe("readZipEntry", () => {
	const requests = recorded("requests").files;
	const wheel = requests.get(WHEEL) ?? new Uint8Array();

	it.effect("reads the entry from the end of the file when the end holds it", () =>
		Effect.gen(function* () {
			const { read, asked } = serving(wheel);
			const entry = yield* readZipEntry(read, isMetadata);

			expect.soft(entry).toEqual({ _tag: "Found", bytes: requests.get(`${WHEEL}.metadata`) });
			expect.soft(asked).toEqual([{ _tag: "Suffix", length: 65_536 }]);
		}),
	);

	it.effect("fetches the directory and the entry where the end does not hold them", () =>
		Effect.gen(function* () {
			const { read, asked } = serving(wheel);
			const entry = yield* readZipEntry(read, isMetadata, 64);

			expect.soft(entry).toEqual({ _tag: "Found", bytes: requests.get(`${WHEEL}.metadata`) });
			expect.soft(asked.map((range) => range._tag)).toEqual(["Suffix", "Span", "Span"]);
		}),
	);

	it.effect.each([
		[
			new TextEncoder().encode("not an archive at all, not even close to one"),
			"it is not a ZIP archive",
		],
		[wheel, "it holds no such entry"],
	] as const)("says why it found nothing", ([bytes, reason]) =>
		Effect.gen(function* () {
			const entry = yield* readZipEntry(serving(new Uint8Array(bytes)).read, () => false);

			expect(entry).toEqual({ _tag: "Unreadable", reason });
		}),
	);
});

/** A `.tar.gz` holding a file at each name of `sizes`, of that many zero bytes, in order. */
const gzippedTar = (sizes: Record<string, number>) =>
	Effect.promise(async () => {
		const tar = await packTar(
			Object.entries(sizes).map(([name, size]) => ({
				header: { name, size, type: "file" as const },
				body: new Uint8Array(size),
			})),
		);
		const gzipped = new Blob([tar]).stream().pipeThrough(new CompressionStream("gzip"));
		return new Uint8Array(await new Response(gzipped).arrayBuffer());
	});

describe("readPkgInfo", () => {
	it.effect("finds PKG-INFO at the top of a .tar.gz", () =>
		Effect.gen(function* () {
			const sdist =
				recorded("requests").files.get("requests-2.32.3.tar.gz") ?? new Uint8Array();
			const entry = yield* readPkgInfo("requests-2.32.3.tar.gz", sdist);
			const text = entry._tag === "Found" ? new TextDecoder().decode(entry.bytes) : "";

			expect(text).toContain("Metadata-Version: 2.1");
		}),
	);

	// Packing and draining 16 MiB takes a tenth of a second alone, and longer
	// beside every other package's tests.
	it.effect(
		"does not keep a PKG-INFO larger than any core metadata file",
		() =>
			Effect.gen(function* () {
				const sdist = yield* gzippedTar({ "demo-1.0/PKG-INFO": 16 * 1024 * 1024 + 1 });

				expect(yield* readPkgInfo("demo-1.0.tar.gz", sdist)).toEqual({
					_tag: "Unreadable",
					reason: "its PKG-INFO is too large to read",
				});
			}),
		30_000,
	);

	it.effect("keeps only the first PKG-INFO an archive holds", () =>
		Effect.gen(function* () {
			const sdist = yield* gzippedTar({ "a/PKG-INFO": 1, "b/PKG-INFO": 2 });
			const entry = yield* readPkgInfo("demo-1.0.tar.gz", sdist);

			expect(entry._tag === "Found" && entry.bytes.length).toBe(1);
		}),
	);

	it.effect.each([
		["demo-1.0.tar.bz2", "no reader for .tar.bz2 archives"],
		["demo-1.0.tar.gz", "it is not a readable .tar.gz"],
	] as const)("says why it cannot read %s", ([filename, reason]) =>
		Effect.gen(function* () {
			const entry = yield* readPkgInfo(filename, new TextEncoder().encode("not an archive"));

			expect(entry).toEqual({ _tag: "Unreadable", reason });
		}),
	);

	it.effect("says when a readable archive holds no PKG-INFO", () =>
		Effect.gen(function* () {
			const tar = yield* gzippedTar({ "demo-1.0/setup.py": 10 });
			const zip = recorded("requests").files.get(WHEEL) ?? new Uint8Array();

			expect.soft(yield* readPkgInfo("demo-1.0.tar.gz", tar)).toEqual({
				_tag: "Unreadable",
				reason: "it holds no PKG-INFO",
			});
			expect.soft(yield* readPkgInfo("demo-1.0.zip", zip)).toEqual({
				_tag: "Unreadable",
				reason: "it holds no such entry",
			});
		}),
	);
});
