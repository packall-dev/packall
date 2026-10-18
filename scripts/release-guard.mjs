// Stops `release` before it publishes a package whose dependencies npm cannot
// install. `changeset publish` skips a private package, but it still publishes
// a public one that depends on it, with `workspace:*` written as a version the
// registry does not have. A public package already on the registry is left
// alone: `changeset publish` will not publish it again.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const manifests = readdirSync("packages").map((dir) =>
	JSON.parse(readFileSync(join("packages", dir, "package.json"), "utf8")),
);
const privateNames = new Set(
	manifests.filter((manifest) => manifest.private).map(({ name }) => name),
);

// `npm` is a `.cmd` shim on Windows, which only a shell can start.
const isPublished = ({ name, version }) => {
	const spec = `${name}@${version}`;
	const result =
		process.platform === "win32"
			? spawnSync(`npm view ${spec} version`, { encoding: "utf8", shell: true })
			: spawnSync("npm", ["view", spec, "version"], { encoding: "utf8" });
	return result.status === 0 && result.stdout.trim() !== "";
};

const blocked = manifests
	.filter((manifest) => !manifest.private)
	.flatMap((manifest) => {
		const needs = Object.keys({
			...manifest.dependencies,
			...manifest.peerDependencies,
		}).filter((name) => privateNames.has(name));
		return needs.length === 0 || isPublished(manifest)
			? []
			: [`${manifest.name}@${manifest.version} depends on private ${needs.join(", ")}`];
	});

if (blocked.length > 0) {
	const message = [
		"release stopped: a public package would publish against versions npm does not have.",
		...blocked.map((line) => `  ${line}`),
		'Publish those packages first: remove "private" from each once its trusted publisher is set up.',
	];
	process.stderr.write(`${message.join("\n")}\n`);
	process.exit(1);
}
