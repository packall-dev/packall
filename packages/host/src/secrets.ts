import type { BundleManifest } from "@packall/core";

function collectScalar(value: unknown, secrets: Set<string>) {
	if (value === undefined || value === null || value === "") return;
	if (typeof value === "function" || typeof value === "symbol")
		throw new TypeError("Expected data in a secret setting");
	const text = String(value);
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

function fieldsOf(value: object, keys: Set<string>) {
	const array = Array.isArray(value);
	if (!array && !isPlainRecord(value)) throw new TypeError("Expected plain secret data");
	const fields: unknown[] = [];
	for (const key of Reflect.ownKeys(value)) {
		if (typeof key !== "string") throw new TypeError("Expected string keys in secret data");
		if (array && key === "length") continue;
		if (!array || !isArrayIndex(key)) collectScalar(key, keys);
		fields.push(ownValue(value, key));
	}
	return fields;
}

function collect(
	value: unknown,
	secrets: Set<string>,
	keys: Set<string>,
	visiting: Set<object>,
): void {
	if (value === null || typeof value !== "object") return collectScalar(value, secrets);
	if (visiting.has(value)) throw new TypeError("Cyclic secret setting");
	visiting.add(value);
	for (const field of fieldsOf(value, keys)) collect(field, secrets, keys, visiting);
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
			collect(ownValue(options, name) ?? field.fallback, values, keys, new Set());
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
	function checkManifest(text: string) {
		// Inspect the logical values the consumer reads, including escaped
		// characters, without invoking plugin serializers a second time.
		const manifest: BundleManifest = JSON.parse(text);
		for (const { url } of Object.values(manifest.registries)) check(url);
		for (const spec of manifest.requested) check(spec);
		for (const warning of manifest.warnings) check(warning);
		for (const root of manifest.roots) {
			check(root.spec);
			for (const version of root.versions) checkVersion(version);
			for (const environment of root.environments ?? []) check(environment);
		}
		for (const pkg of manifest.packages) checkPackage(pkg);
		check(manifest.options.layout);
		checkFields(manifest.options, [
			"layout",
			"platformThreshold",
			"allVersions",
			"includePrerelease",
			"integrityVerified",
		]);
	}
	function checkFields(record: object, reserved: string[]) {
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
		get checks() {
			return values.size || keys.size ? { check, checkManifest } : undefined;
		},
	};
}
