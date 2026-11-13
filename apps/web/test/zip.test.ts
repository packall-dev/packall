import { isZipError } from "effect/encoding/Zip";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createZip } from "../src/features/runner/shell/zip";
import { createZipInWorker } from "../src/features/runner/shell/zip-worker";

const text = (value: string) => new TextEncoder().encode(value);

const storedEntries = (zip: Uint8Array): ReadonlyMap<string, string> => {
	const decoder = new TextDecoder();
	const entries = new Map<string, string>();
	let offset = 0;

	while (new DataView(zip.buffer, zip.byteOffset + offset).getUint32(0, true) === 0x04034b50) {
		const view = new DataView(zip.buffer, zip.byteOffset + offset);
		const size = view.getUint32(18, true);
		const nameLength = view.getUint16(26, true);
		const extraLength = view.getUint16(28, true);
		const nameStart = offset + 30;
		const dataStart = nameStart + nameLength + extraLength;
		const name = decoder.decode(zip.subarray(nameStart, nameStart + nameLength));
		entries.set(name, decoder.decode(zip.subarray(dataStart, dataStart + size)));
		offset = dataStart + size;
	}

	return entries;
};

describe("createZip", () => {
	it("keeps each artifact's folder path", async () => {
		const zip = await createZip([
			{ path: "react/@19.2.8.tgz", bytes: text("react") },
			{ path: "bundle/react/@19.2.8.tgz", bytes: text("bundle") },
			{ path: "IMPORT.md", bytes: text("guide") },
			{ path: "bundle-manifest.json", bytes: text("manifest") },
		]);
		const end = new DataView(zip.buffer, zip.byteOffset + zip.length - 22);
		const centralOffset = end.getUint32(16, true);

		expect(end.getUint32(0, true)).toBe(0x06054b50);
		expect(new DataView(zip.buffer, zip.byteOffset + centralOffset).getUint32(0, true)).toBe(
			0x02014b50,
		);
		expect(storedEntries(zip)).toEqual(
			new Map([
				["react/@19.2.8.tgz", "react"],
				["bundle/react/@19.2.8.tgz", "bundle"],
				["IMPORT.md", "guide"],
				["bundle-manifest.json", "manifest"],
			]),
		);
	});

	// Two builds of one bundle are compared byte for byte, so no entry may
	// carry the time it was packed.
	it("stamps every entry with the same fixed time", async () => {
		const zip = await createZip([{ path: "a/b.tgz", bytes: text("b") }]);
		const header = new DataView(zip.buffer, zip.byteOffset);

		expect.soft(header.getUint16(8, true)).toBe(0); // stored
		expect.soft(header.getUint16(10, true)).toBe(0); // DOS time 00:00:00
		expect.soft(header.getUint16(12, true)).toBe(0x0021); // DOS date 1980-01-01
	});

	it("writes a Windows-style path with forward slashes", async () => {
		const zip = await createZip([{ path: "a\\b.tgz", bytes: text("b") }]);

		expect(storedEntries(zip)).toEqual(new Map([["a/b.tgz", "b"]]));
	});

	it("rejects with a ZipError for a path it refuses", async () => {
		await expect(createZip([{ path: "C:x", bytes: text("x") }])).rejects.toSatisfy(isZipError);
	});
});

/**
 * A page and a worker that talk through events, as the real ones do, with the
 * worker module loaded into this test's global scope.
 */
const withFakeWorker = async () => {
	const workerScope = new EventTarget();
	const page = new EventTarget();
	vi.stubGlobal(
		"self",
		Object.assign(workerScope, {
			postMessage: (data: unknown) =>
				page.dispatchEvent(new MessageEvent("message", { data })),
		}),
	);
	vi.stubGlobal(
		"Worker",
		class extends EventTarget {
			constructor() {
				super();
				page.addEventListener("message", (event) =>
					this.dispatchEvent(
						new MessageEvent("message", { data: (event as MessageEvent).data }),
					),
				);
			}
			postMessage(data: unknown) {
				workerScope.dispatchEvent(new MessageEvent("message", { data }));
			}
			terminate() {}
		},
	);
	vi.resetModules();
	await import("../src/features/runner/shell/zip.worker");
};

describe("createZipInWorker", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("resolves with the archive the worker sends back", async () => {
		await withFakeWorker();

		const zip = await createZipInWorker([{ path: "a/b.tgz", bytes: text("b") }]);

		expect(storedEntries(zip)).toEqual(new Map([["a/b.tgz", "b"]]));
	});

	it("rejects with the reason the worker sends back", async () => {
		await withFakeWorker();

		await expect(createZipInWorker([{ path: "C:x", bytes: text("x") }])).rejects.toThrow(
			"drive letter",
		);
	});
});
