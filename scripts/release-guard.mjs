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
const publication = ({ name, version }) => {
	const spec = `${name}@${version}`;
	const result =
		process.platform === "win32"
			? spawnSync(`npm view ${spec} version`, { encoding: "utf8", shell: true })
			: spawnSync("npm", ["view", spec, "version"], { encoding: "utf8" });
	// A known package without this version prints nothing; an unknown one fails with E404.
	if (result.status === 0) return result.stdout.trim() === "" ? "unpublished" : "published";
	if (result.stderr.includes("E404")) return "unpublished";
	const [reason = `npm view exited with ${result.status}`] = result.stderr
		.split("\n")
		.filter((line) => /^npm (error|ERR!)/.test(line));
	return { failure: reason.trim() };
};

const needsOf = (manifest) =>
	Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }).filter((name) =>
		privateNames.has(name),
	);

const checked = manifests
	.filter((manifest) => !manifest.private && needsOf(manifest).length > 0)
	.map((manifest) => ({
		line: `${manifest.name}@${manifest.version} depends on private ${needsOf(manifest).join(", ")}`,
		state: publication(manifest),
	}));
const unpublished = checked.filter(({ state }) => state === "unpublished");
// Fails closed: a version npm could not be asked about may be one it does not have.
const unknown = checked.filter(({ state }) => typeof state === "object");

if (unpublished.length + unknown.length > 0) {
	const message = [
		...(unpublished.length === 0
			? []
			: [
					"release stopped: a public package would publish against versions npm does not have.",
					...unpublished.map(({ line }) => `  ${line}`),
					'Publish those packages first: remove "private" from each once its trusted publisher is set up.',
				]),
		...(unknown.length === 0
			? []
			: [
					"release stopped: could not confirm with npm whether these are published.",
					...unknown.map(({ line, state }) => `  ${line}: ${state.failure}`),
				]),
	];
	process.stderr.write(`${message.join("\n")}\n`);
	process.exit(1);
}
