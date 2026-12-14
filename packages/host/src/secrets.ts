import type { BundleManifest } from "@packall/core";

function collectScalar(value: unknown, secrets: Set<string>) {
	if (value === undefined || value === null || value === "") return;
	if (typeof value === "function" || typeof value === "symbol")
		throw new TypeError("Expected data in a secret setting");
	const text = String(value);
	secrets.add(text);
	for (const line of text.split(/[\r\n]+/)) if (line) secrets.add(line);
}

function fieldsOf(value: object) {
	const array = Array.isArray(value);
	const prototype = Object.getPrototypeOf(value);
	if (!array && prototype !== Object.prototype && prototype !== null)
		throw new TypeError("Expected plain secret data");
	const fields: unknown[] = [];
	for (const key of Reflect.ownKeys(value)) {
		if (array && key === "length") continue;
		const descriptor = Object.getOwnPropertyDescriptor(value, key);
		if (!descriptor || !("value" in descriptor)) throw new TypeError("Secret accessor");
		fields.push(descriptor.value);
	}
	return fields;
}

function collect(value: unknown, secrets: Set<string>, visiting: Set<object>): void {
	if (value === null || typeof value !== "object") return collectScalar(value, secrets);
	if (visiting.has(value)) throw new TypeError("Cyclic secret setting");
	visiting.add(value);
	for (const field of fieldsOf(value)) collect(field, secrets, visiting);
	visiting.delete(value);
}

export function secretValues() {
	const values = new Set<string>();
	function remember(
		fields: Readonly<
			Record<string, { readonly secret?: boolean; readonly fallback?: unknown }>
		>,
		options: Readonly<Record<string, unknown>>,
	) {
		for (const [name, field] of Object.entries(fields)) {
			if (field.secret) collect(options[name] ?? field.fallback, values, new Set());
		}
	}
	function contains(text: string) {
		for (const value of values) {
			if (!text.includes(value)) continue;
			// Short scalar values also occur inside ordinary file names and words.
			if (value.length > 3 || text.split(/[^\p{L}\p{N}]+/u).includes(value) || text === value)
				return true;
		}
		return false;
	}
	function check(text: string) {
		if (contains(text)) throw new TypeError("Secret in generated output");
	}
	function checkManifest(text: string) {
		if (!values.size) return;
		// Examine the same logical values that a consumer will read, including
		// escaped characters, without running plugin serializers a second time.
		const manifest: BundleManifest = JSON.parse(text, (_key, value: unknown) => {
			if (typeof value === "string" && value.length > 3) check(value);
			return value;
		});
		checkFields(manifest.options, [
			"layout",
			"platformThreshold",
			"allVersions",
			"includePrerelease",
			"integrityVerified",
		]);
		for (const pkg of manifest.packages)
			for (const file of pkg.files) checkFields(file, ["filename", "path", "url", "bytes"]);
	}
	function checkFields(record: object, reserved: string[]) {
		for (const [key, value] of Object.entries(record)) {
			if (reserved.includes(key)) continue;
			check(key);
			if (value && typeof value === "object") checkFields(value, []);
			else check(String(value));
		}
	}
	return {
		remember,
		contains,
		get checks() {
			return values.size ? { check, checkManifest } : undefined;
		},
	};
}
