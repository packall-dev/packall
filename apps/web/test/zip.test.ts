import { describe, expect, it } from "vitest";

import { createZip } from "../src/features/runner/shell/zip";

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
	it("keeps each artifact's folder path", () => {
		const zip = createZip([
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
});
