type Entry = {
	readonly path: string;
	readonly bytes: Uint8Array;
};

const LOCAL_HEADER_BYTES = 30;
const CENTRAL_HEADER_BYTES = 46;
const END_BYTES = 22;
const UTF8_FLAG = 0x0800;
const ZIP_VERSION = 20;
const MINIMUM_DOS_DATE = 0x0021;

export const createZip = (entries: ReadonlyArray<Entry>): Uint8Array => {
	if (entries.length > 0xffff) throw new Error("A ZIP cannot contain more than 65535 files");

	const encoder = new TextEncoder();
	const localParts: Array<Uint8Array> = [];
	const centralParts: Array<Uint8Array> = [];
	let localOffset = 0;

	for (const entry of entries) {
		const name = encoder.encode(entry.path.replaceAll("\\", "/"));
		if (name.length > 0xffff) throw new Error(`ZIP path is too long: ${entry.path}`);
		if (entry.bytes.length > 0xffffffff)
			throw new Error(`ZIP entry is too large: ${entry.path}`);

		const checksum = crc32(entry.bytes);
		const local = new Uint8Array(LOCAL_HEADER_BYTES + name.length + entry.bytes.length);
		const localView = new DataView(local.buffer);
		localView.setUint32(0, 0x04034b50, true);
		localView.setUint16(4, ZIP_VERSION, true);
		localView.setUint16(6, UTF8_FLAG, true);
		// Tarballs are already compressed. Storing them avoids recompressing a
		// large bundle on the browser's main thread.
		localView.setUint16(8, 0, true);
		localView.setUint16(10, 0, true);
		localView.setUint16(12, MINIMUM_DOS_DATE, true);
		localView.setUint32(14, checksum, true);
		localView.setUint32(18, entry.bytes.length, true);
		localView.setUint32(22, entry.bytes.length, true);
		localView.setUint16(26, name.length, true);
		local.set(name, LOCAL_HEADER_BYTES);
		local.set(entry.bytes, LOCAL_HEADER_BYTES + name.length);
		localParts.push(local);

		const central = new Uint8Array(CENTRAL_HEADER_BYTES + name.length);
		const centralView = new DataView(central.buffer);
		centralView.setUint32(0, 0x02014b50, true);
		centralView.setUint16(4, ZIP_VERSION, true);
		centralView.setUint16(6, ZIP_VERSION, true);
		centralView.setUint16(8, UTF8_FLAG, true);
		centralView.setUint16(10, 0, true);
		centralView.setUint16(12, 0, true);
		centralView.setUint16(14, MINIMUM_DOS_DATE, true);
		centralView.setUint32(16, checksum, true);
		centralView.setUint32(20, entry.bytes.length, true);
		centralView.setUint32(24, entry.bytes.length, true);
		centralView.setUint16(28, name.length, true);
		centralView.setUint32(42, localOffset, true);
		central.set(name, CENTRAL_HEADER_BYTES);
		centralParts.push(central);

		localOffset += local.length;
	}

	const centralSize = centralParts.reduce((size, part) => size + part.length, 0);
	const end = new Uint8Array(END_BYTES);
	const endView = new DataView(end.buffer);
	endView.setUint32(0, 0x06054b50, true);
	endView.setUint16(8, entries.length, true);
	endView.setUint16(10, entries.length, true);
	endView.setUint32(12, centralSize, true);
	endView.setUint32(16, localOffset, true);

	const zip = new Uint8Array(localOffset + centralSize + END_BYTES);
	let offset = 0;
	for (const part of [...localParts, ...centralParts, end]) {
		zip.set(part, offset);
		offset += part.length;
	}

	return zip;
};

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
	let checksum = value;
	for (let bit = 0; bit < 8; bit += 1) {
		checksum = (checksum & 1) === 1 ? 0xedb88320 ^ (checksum >>> 1) : checksum >>> 1;
	}
	return checksum >>> 0;
});

const crc32 = (bytes: Uint8Array): number => {
	let checksum = 0xffffffff;
	for (const byte of bytes) {
		const tableValue = CRC_TABLE.at((checksum ^ byte) & 0xff) ?? 0;
		checksum = tableValue ^ (checksum >>> 8);
	}
	return (checksum ^ 0xffffffff) >>> 0;
};
