import { readFileSync } from "node:fs";

const sourceCondition: string = JSON.parse(
	readFileSync(new URL("../../../tsconfig.base.json", import.meta.url), "utf8"),
).compilerOptions.customConditions[0];

type Manifest = {
	readonly name: string;
	readonly bin?: Readonly<Record<string, string>>;
	readonly exports: Readonly<Record<string, string | Readonly<Record<string, string>>>>;
};

/** Only source modules get API pages. Binaries and metadata have no importable API. */
export function apiModules(manifest: Manifest) {
	const executables = new Set(Object.values(manifest.bin ?? {}));
	const entries = Object.entries(manifest.exports).flatMap(([subpath, target]) => {
		const source = typeof target === "object" && target[sourceCondition];
		if (typeof source !== "string" || executables.has(source)) return [];
		const slug = subpath.slice(2);
		return [{ slug, source, file: `${slug || "index"}.mdx` }];
	});
	const main = entries.find((entry) => entry.slug === "");
	if (!main) throw new Error(`${manifest.name} has no "." export with a source condition`);
	return [main, ...entries.filter((entry) => entry !== main)];
}
