import type { BundleManifest } from "@packall/core";

const hostOptions = [
	"layout",
	"platformThreshold",
	"allVersions",
	"includePrerelease",
	"integrityVerified",
];

function rememberText(text: string, secrets: Set<string>) {
	if (!text) return;
	secrets.add(text);
	for (const line of text.split(/[\r\n]+/)) if (line) secrets.add(line);
}

function ownValue(value: object, key: PropertyKey): unknown {
	const descriptor = Object.getOwnPropertyDescriptor(value, key);
	if (descriptor && !("value" in descriptor)) throw new TypeError("Secret accessor");
	return descriptor?.value;
}

function isArrayIndex(key: string) {
	return /^(0|[1-9]\d*)$/.test(key) && Number(key) < 2 ** 32 - 1;
}

function isPlainRecord(value: object) {
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function fieldsOf(value: object, onKey: (text: string) => void) {
	const array = Array.isArray(value);
	if (array ? Object.getPrototypeOf(value) !== Array.prototype : !isPlainRecord(value))
		throw new TypeError("Expected plain data");
	const fields: unknown[] = [];
	for (const key of Reflect.ownKeys(value)) {
		if (typeof key !== "string") throw new TypeError("Expected string keys in secret data");
		if (array && key === "length") continue;
		if (!array || !isArrayIndex(key)) onKey(key);
		fields.push(ownValue(value, key));
	}
	return fields;
}

function visit(
	value: unknown,
	onValue: (text: string) => void,
	onKey: (text: string) => void,
	visiting = new Set<object>(),
): void {
	if (value === null || value === undefined) return;
	if (typeof value === "function" || typeof value === "symbol")
		throw new TypeError("Expected data");
	if (typeof value !== "object") return onValue(String(value));
	if (visiting.has(value)) throw new TypeError("Cyclic data");
	visiting.add(value);
	for (const field of fieldsOf(value, onKey)) visit(field, onValue, onKey, visiting);
	visiting.delete(value);
}

// Check the characters outside each literal occurrence. Splitting the text
// into words would also split a credential like "a-b".
function hasToken(text: string, token: string) {
	let offset = text.indexOf(token);
	while (offset !== -1) {
		const end = offset + token.length;
		const left = text.slice(Math.max(0, offset - 2), offset);
		const right = text.slice(end, end + 2);
		if (!/[\p{L}\p{N}]$/u.test(left) && !/^[\p{L}\p{N}]/u.test(right)) return true;
		offset = text.indexOf(token, offset + 1);
	}
	return false;
}

export function secretValues() {
	const keys = new Set<string>();
	const values = new Set<string>();
	function remember(
		fields: Readonly<
			Record<string, { readonly secret?: boolean; readonly fallback?: unknown }>
		>,
		options: Readonly<Record<string, unknown>>,
	) {
		for (const [name, field] of Object.entries(fields)) {
			if (!field.secret) continue;
			visit(
				ownValue(options, name) ?? field.fallback,
				(text) => rememberText(text, values),
				(key) => rememberText(key, keys),
			);
		}
	}
	function contains(text: string) {
		for (const value of values)
			if (value.length > 3 ? text.includes(value) : hasToken(text, value)) return true;
		for (const key of keys) if (hasToken(text, key)) return true;
		return false;
	}
	function check(text: string) {
		if (contains(text)) throw new TypeError("Secret in generated output");
	}
	function checkExtension(kind: "options" | "file", fields: Readonly<Record<string, unknown>>) {
		if (!isPlainRecord(fields)) throw new TypeError("Expected manifest fields");
		if (kind === "options" && hostOptions.some((name) => Object.hasOwn(fields, name)))
			throw new TypeError("Reserved manifest option");
		visit(fields, check, check);
	}
	function checkVersion(version: string) {
		// A short numeric secret like "1" can also be a resolved version.
		if (!/^\d{1,3}$/.test(version)) check(version);
	}
	function checkPackage(pkg: BundleManifest["packages"][number]) {
		check(pkg.name);
		checkVersion(pkg.version);
		if (pkg.registry) check(pkg.registry);
		for (const reason of pkg.reasons) check(reason);
		for (const file of pkg.files) {
			check(file.filename);
			check(file.path);
			check(file.url);
			checkFields(file, ["filename", "path", "url", "bytes"]);
		}
	}
	function checkRoot(root: BundleManifest["roots"][number]) {
		check(root.spec);
		for (const version of root.versions) checkVersion(version);
		for (const environment of root.environments ?? []) check(environment);
	}
	function checkManifest(text: string) {
		if (!values.size && !keys.size) return;
		// Inspect the logical values the consumer reads, including escaped
		// characters, without invoking plugin serializers a second time.
		const manifest: BundleManifest = JSON.parse(text);
		for (const { url } of Object.values(manifest.registries)) check(url);
		for (const spec of manifest.requested) check(spec);
		for (const warning of manifest.warnings) check(warning);
		for (const root of manifest.roots) checkRoot(root);
		for (const pkg of manifest.packages) checkPackage(pkg);
		checkFields(manifest.options, hostOptions);
	}
	function checkFields(record: object, reserved: ReadonlyArray<string>) {
		for (const [key, value] of Object.entries(record)) {
			if (reserved.includes(key)) continue;
			if (!Array.isArray(record)) check(key);
			if (value && typeof value === "object") checkFields(value, []);
			else check(String(value));
		}
	}
	return {
		remember,
		contains,
		checks: { check, checkManifest, checkExtension },
	};
}
