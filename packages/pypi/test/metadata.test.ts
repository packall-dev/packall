import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Tar from "effect/encoding/Tar";
import * as Stream from "effect/Stream";

import { buildRequirementsOf } from "../src/metadata/build-system.js";
import { readCoreMetadata } from "../src/metadata/core-metadata.js";
import { readPkgInfo, readPyproject, readSdistMetadata } from "../src/metadata/sdist.js";
import { readTarEntries } from "../src/metadata/tar.js";
import type { ByteRange, Slice } from "../src/metadata/zip.js";
import { readZipEntry } from "../src/metadata/zip.js";
import { parseRequirement } from "../src/requirement.js";
import { recorded } from "./fixtures.js";

const WHEEL = "requests-2.32.3-py3-none-any.whl";

describe("parseRequirement", () => {
	it.each([
		["idna<4,>=2.5", { name: "idna", specifier: "<4,>=2.5" }],
		["charset-normalizer <4,>=2", { name: "charset-normalizer", specifier: "<4,>=2" }],
		["Foo.Bar (>=1.0, <2)", { name: "foo-bar", specifier: ">=1.0,<2" }],
		["child (>=2.5, <4,)", { name: "child", specifier: ">=2.5,<4" }],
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
	])("cannot say for an sdist at %s with %j", (version, fields, reason) => {
		expect(readCoreMetadata(metadata(version, ...fields), "sdist")).toEqual({
			_tag: "Unknown",
			reason,
		});
	});

	it.each([
		["a file with no Metadata-Version", metadata(undefined, "Requires-Dist: idna"), "wheel"],
		["an empty file", "", "wheel"],
		["an HTML page", "<html>Upstream temporarily unavailable</html>", "wheel"],
		["an sdist's file with no Metadata-Version", metadata(undefined), "sdist"],
	] as const)("cannot say from %s", (_, text, source) => {
		expect(readCoreMetadata(text, source)).toEqual({
			_tag: "Unknown",
			reason: "its core metadata names no Metadata-Version",
		});
	});

	it.each([
		["", "wheel"],
		["nonsense", "wheel"],
		["3.0", "wheel"],
		["2", "sdist"],
	] as const)("cannot say from Metadata-Version %j", (version, source) => {
		expect(readCoreMetadata(metadata(version), source)).toEqual({
			_tag: "Unknown",
			reason: `its core metadata is Metadata-Version ${JSON.stringify(version)}, which this reader does not know`,
		});
	});

	it.each(["1.0", "2.4", "2.9"])(
		"reads a wheel's file at Metadata-Version %s with no dependencies",
		(version) => {
			expect(readCoreMetadata(metadata(version), "wheel")).toEqual({
				_tag: "Read",
				edges: [],
			});
		},
	);

	it("drops the control characters a value holds, which would reach the terminal", () => {
		const read = readCoreMetadata(metadata("1.0\u001b]8;;https://example.com\u0007"), "sdist");

		expect(read).toEqual({
			_tag: "Unknown",
			reason: 'its core metadata is Metadata-Version "1.0]8;;https://example.com", which this reader does not know',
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

	it.each(["2.2", "2.4", "2.9"])("reads an sdist at %s", (version) => {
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
			expect.soft(asked).toEqual([{ _tag: "Suffix", length: 65_557 }]);
		}),
	);

	it.effect("finds the end record behind the longest comment it can carry", () =>
		Effect.gen(function* () {
			const commented = new Uint8Array(wheel.length + 0xff_ff);
			commented.set(wheel);
			new DataView(commented.buffer).setUint16(wheel.length - 2, 0xff_ff, true);
			const { read, asked } = serving(commented);
			const entry = yield* readZipEntry(read, isMetadata);

			expect.soft(entry).toEqual({ _tag: "Found", bytes: requests.get(`${WHEEL}.metadata`) });
			expect.soft(asked[0]).toEqual({ _tag: "Suffix", length: 65_557 });
		}),
	);

	it.effect("ignores an end-record signature inside the ZIP comment", () =>
		Effect.gen(function* () {
			const comment = new Uint8Array(32);
			new DataView(comment.buffer).setUint32(4, 0x06_05_4b_50, true);
			const commented = new Uint8Array(wheel.length + comment.length);
			commented.set(wheel);
			new DataView(commented.buffer).setUint16(wheel.length - 2, comment.length, true);
			commented.set(comment, wheel.length);
			const { read } = serving(commented);
			const entry = yield* readZipEntry(read, isMetadata);

			expect(entry).toEqual({ _tag: "Found", bytes: requests.get(`${WHEEL}.metadata`) });
		}),
	);

	it.effect("does not fetch an invalid byte range for an empty central directory", () =>
		Effect.gen(function* () {
			// 32 leading padding bytes followed by an empty 22-byte EOCD pointing to offset 0, size 0.
			const emptyZip = new Uint8Array(54);
			new DataView(emptyZip.buffer).setUint32(32, 0x06_05_4b_50, true);
			const { read, asked } = serving(emptyZip);
			const entry = yield* readZipEntry(read, isMetadata, 22);

			expect.soft(entry).toEqual({ _tag: "Unreadable", reason: "it holds no such entry" });
			expect.soft(asked).toEqual([{ _tag: "Suffix", length: 22 }]);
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

/** A tar of `entries`, in order. */
const tarOfEntries = (entries: ReadonlyArray<Tar.Entry>) =>
	Stream.fromIterable(entries).pipe(
		Stream.pipeThroughChannel(Tar.encode()),
		Stream.runCollect,
		Effect.map((chunks) => new Uint8Array(Buffer.concat(chunks))),
	);

/** A tar holding a file at each name of `sizes`, of that many zero bytes, in order. */
const tarOf = (sizes: Record<string, number>) =>
	tarOfEntries(Object.entries(sizes).map(([name, size]) => Tar.file(name, new Uint8Array(size))));

/** `parts` one after another, gzipped. */
const gzipped = (...parts: ReadonlyArray<Uint8Array<ArrayBuffer>>) =>
	Effect.promise(async () => {
		const stream = new Blob([...parts]).stream().pipeThrough(new CompressionStream("gzip"));
		return new Uint8Array(await new Response(stream).arrayBuffer());
	});

/** A `.tar.gz` holding a file at each name of `sizes`, of that many zero bytes, in order. */
const gzippedTar = (sizes: Record<string, number>) => Effect.flatMap(tarOf(sizes), gzipped);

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

	// Packing and gzipping 16 MiB takes a tenth of a second alone, and longer
	// beside every other package's tests.
	it.effect(
		"does not keep a PKG-INFO larger than any core metadata file",
		() =>
			Effect.gen(function* () {
				const sdist = yield* gzippedTar({ "demo-1.0/PKG-INFO": 16 * 1024 * 1024 + 1 });

				expect(yield* readPkgInfo("demo-1.0.tar.gz", sdist)).toEqual({
					_tag: "Unreadable",
					reason: "the entry is too large to read",
				});
			}),
		30_000,
	);

	it.effect("reads the first PKG-INFO an archive holds", () =>
		Effect.gen(function* () {
			const sdist = yield* gzippedTar({ "a/PKG-INFO": 1, "b/PKG-INFO": 2 });
			const entry = yield* readPkgInfo("demo-1.0.tar.gz", sdist);

			expect(entry._tag === "Found" && entry.bytes.length).toBe(1);
		}),
	);

	it.effect.each([120, 200, 300])("finds a PKG-INFO under a directory %i long", (length) =>
		Effect.gen(function* () {
			const sdist = yield* gzippedTar({
				[`${"d".repeat(length)}/setup.py`]: 700,
				[`${"d".repeat(length)}/PKG-INFO`]: 3,
			});
			const entry = yield* readPkgInfo("demo-1.0.tar.gz", sdist);
			// The whole name, as the USTAR prefix (120) or a PAX record (200, 300)
			// carries it, read back by the hand-written reader.
			const [named] = yield* readTarEntries(
				new Blob([sdist]).stream().pipeThrough(new DecompressionStream("gzip")),
				[(name) => name === `${"d".repeat(length)}/PKG-INFO`],
			);

			expect.soft(entry._tag === "Found" && entry.bytes.length).toBe(3);
			expect.soft(named?._tag).toBe("Found");
		}),
	);

	it.effect("reads the size a PAX record gives over the one its header gives", () =>
		Effect.gen(function* () {
			const record = new TextEncoder().encode("11 size=72\n");
			const tar = yield* tarOfEntries([
				Tar.file("PaxHeader", record),
				Tar.file("demo-1.0/PKG-INFO", new Uint8Array(72)),
			]);
			// `Tar.encode` refuses a `size` record of the caller's, so the record is
			// written as a file and its type set to `x` here. That leaves its checksum
			// stale, which the reader under test does not check.
			tar.set(new TextEncoder().encode("x"), 156);
			// The file's own header, a block past the record's, gives 46 bytes, in octal.
			tar.set(new TextEncoder().encode("00000000056\0"), 1024 + 124);
			const entry = yield* readPkgInfo("demo-1.0.tar.gz", yield* gzipped(tar));

			expect(entry._tag === "Found" && entry.bytes.length).toBe(72);
		}),
	);

	it.effect("reads nothing past the archive's end marker", () =>
		Effect.gen(function* () {
			const sdist = yield* gzipped(
				yield* tarOf({ "demo-1.0/setup.py": 10 }),
				yield* tarOf({ "demo-1.0/PKG-INFO": 3 }),
			);

			expect(yield* readPkgInfo("demo-1.0.tar.gz", sdist)).toEqual({
				_tag: "Unreadable",
				reason: "it holds no such entry",
			});
		}),
	);

	it.effect("says when the archive ends inside an entry", () =>
		Effect.gen(function* () {
			const tar = yield* tarOf({ "demo-1.0/setup.py": 2000, "demo-1.0/PKG-INFO": 3 });
			const sdist = yield* gzipped(tar.slice(0, 1024));

			expect(yield* readPkgInfo("demo-1.0.tar.gz", sdist)).toEqual({
				_tag: "Unreadable",
				reason: "the archive ends inside an entry",
			});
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
			const nothing = { _tag: "Unreadable", reason: "it holds no such entry" };

			expect.soft(yield* readPkgInfo("demo-1.0.tar.gz", tar)).toEqual(nothing);
			expect.soft(yield* readPkgInfo("demo-1.0.zip", zip)).toEqual(nothing);
		}),
	);
});

const found = (text: string) => ({ _tag: "Found", bytes: new TextEncoder().encode(text) }) as const;

describe("buildRequirementsOf", () => {
	const SETUPTOOLS = { _tag: "Read", requirements: ["setuptools>=40.8.0"] };

	it.each([
		[
			"a [build-system] table's requires",
			found(
				'[build-system]\nrequires = ["hatchling>=1.26"]\nbuild-backend = "hatchling.build"\n',
			),
			{ _tag: "Read", requirements: ["hatchling>=1.26"] },
		],
		[
			"an empty requires",
			found("[build-system]\nrequires = []\n"),
			{ _tag: "Read", requirements: [] },
		],
		[
			"a pyproject.toml without [build-system]",
			found("[tool.black]\nline-length = 99\n"),
			SETUPTOOLS,
		],
		[
			"an sdist without a pyproject.toml",
			{ _tag: "Unreadable", reason: "it holds no such entry" },
			SETUPTOOLS,
		],
		[
			"a [build-system] table without requires",
			found('[build-system]\nbuild-backend = "setuptools.build_meta"\n'),
			{
				_tag: "Unknown",
				reason: "its pyproject.toml's [build-system] table has no requires, which pip refuses",
			},
		],
		[
			"a requires that is not a list of strings",
			found('[build-system]\nrequires = "setuptools"\n'),
			{
				_tag: "Unknown",
				reason: "its pyproject.toml's [build-system].requires is not a list of strings",
			},
		],
		[
			"a pyproject.toml that is not TOML",
			found("[build-system\n"),
			{ _tag: "Unknown", reason: "its pyproject.toml is not valid TOML" },
		],
		[
			"an archive that does not read",
			{ _tag: "Unreadable", reason: "it is not a readable .tar.gz" },
			{
				_tag: "Unknown",
				reason: "its pyproject.toml could not be read: it is not a readable .tar.gz",
			},
		],
	] as const)("reads %s", (_, entry, requirements) => {
		expect(buildRequirementsOf(entry)).toEqual(requirements);
	});

	it.effect("finds the pyproject.toml at an sdist's top, and no other", () =>
		Effect.gen(function* () {
			const nested = yield* gzippedTar({ "demo-1.0/docs/pyproject.toml": 10 });
			const top = yield* gzippedTar({ "demo-1.0/pyproject.toml": 10 });

			expect.soft(yield* readPyproject("demo-1.0.tar.gz", nested)).toEqual({
				_tag: "Unreadable",
				reason: "it holds no such entry",
			});
			expect.soft((yield* readPyproject("demo-1.0.tar.gz", top))._tag).toBe("Found");
		}),
	);
});

describe("readSdistMetadata", () => {
	it.effect("keeps pyproject.toml if inflation fails before PKG-INFO", () =>
		Effect.gen(function* () {
			const tar = yield* tarOf({ "demo/pyproject.toml": 1 });
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(tar.slice(0, 1024));
				},
				pull(controller) {
					controller.error(new Error("inflate failed"));
				},
			});
			expect(
				yield* readTarEntries(stream, [
					(name) => name.endsWith("/PKG-INFO"),
					(name) => name.endsWith("/pyproject.toml"),
				]),
			).toEqual([
				{ _tag: "Unreadable", reason: "it is not a readable .tar.gz" },
				{ _tag: "Found", bytes: new Uint8Array(1) },
			]);
		}),
	);

	it.effect("returns the same bytes as reading each file separately", () =>
		Effect.gen(function* () {
			const sdist =
				recorded("cryptography").files.get("cryptography-45.0.7.tar.gz") ??
				new Uint8Array();
			const combined = yield* readSdistMetadata("cryptography-45.0.7.tar.gz", sdist);

			expect
				.soft(combined.pkgInfo)
				.toEqual(yield* readPkgInfo("cryptography-45.0.7.tar.gz", sdist));
			expect
				.soft(combined.pyproject)
				.toEqual(yield* readPyproject("cryptography-45.0.7.tar.gz", sdist));
		}),
	);

	it.effect(
		"keeps an entry found before archive truncation while reporting the missing entry truncated",
		() =>
			Effect.gen(function* () {
				const tar = yield* tarOf({
					"demo-1.0/PKG-INFO": 10,
					"demo-1.0/big.py": 2000,
					"demo-1.0/pyproject.toml": 10,
				});
				const sdist = yield* gzipped(tar.slice(0, 2048));
				const combined = yield* readSdistMetadata("demo-1.0.tar.gz", sdist);

				expect.soft(combined.pkgInfo).toEqual(yield* readPkgInfo("demo-1.0.tar.gz", sdist));
				expect
					.soft(combined.pyproject)
					.toEqual(yield* readPyproject("demo-1.0.tar.gz", sdist));
				expect.soft(combined.pkgInfo._tag).toBe("Found");
				expect.soft(combined.pyproject).toEqual({
					_tag: "Unreadable",
					reason: "the archive ends inside an entry",
				});
			}),
	);
});
