import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Minimatch } from "minimatch";
import { parse } from "yaml";

const patterns = Schema.Array(Schema.String);
const workspaceFile = Schema.Struct({ packages: Schema.optional(patterns) });
const decodeWorkspace = Schema.decodeUnknownSync(workspaceFile);
const projectInfo = Schema.decodeUnknownEffect(
	Schema.fromJsonString(
		Schema.Struct({
			packageManager: Schema.optional(Schema.String),
			workspaces: Schema.optional(Schema.Union([patterns, workspaceFile])),
		}),
	),
);

export type Project = { dir: string; declared: string | undefined; members: readonly Minimatch[] };

function includes(members: readonly Minimatch[], relative: string) {
	return (
		members.some((rule) => !rule.negate && rule.match(relative)) &&
		members.every((rule) => !rule.negate || rule.match(relative))
	);
}

export function projectAt(dir: string) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const manifest = path.join(dir, "package.json");
		const info = (yield* fs.exists(manifest))
			? yield* projectInfo(yield* fs.readFileString(manifest))
			: undefined;
		const workspace = path.join(dir, "pnpm-workspace.yaml");
		const yaml = (yield* fs.exists(workspace))
			? yield* fs.readFileString(workspace)
			: undefined;
		const entries = info?.workspaces ?? [];
		const globs = "length" in entries ? entries : entries.packages;
		const members = yield* Effect.try(() => {
			const packages =
				yaml === undefined ? undefined : decodeWorkspace(parse(yaml) ?? {}).packages;
			return (packages ?? globs ?? []).map(
				(glob) =>
					new Minimatch(glob.replace(/^(!?)\.\//, "$1").replace(/\/+$/, ""), {
						platform: "linux",
					}),
			);
		});
		return { dir, declared: info?.packageManager, members };
	});
}

export function enclosingWorkspace(start: string) {
	return Effect.gen(function* () {
		const path = yield* Path.Path;
		for (let dir = path.dirname(start); dir !== start; dir = path.dirname(dir)) {
			const project = yield* projectAt(dir);
			const relative = path.relative(dir, start).split(path.sep).join("/");
			if (includes(project.members, relative)) return project;
			if (path.dirname(dir) === dir) break;
		}
		return undefined;
	});
}

const excluded = new Set(["node_modules", ".git", ".hg", ".svn"]);

function copyManifest(source: string, target: string) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const manifest = path.join(source, "package.json");
		if (!(yield* fs.exists(manifest)) || (yield* fs.lstat(manifest)).type !== "File") return;
		yield* fs.makeDirectory(target, { recursive: true });
		yield* fs.copyFile(manifest, path.join(target, "package.json"));
	});
}

export function copyManifests(
	project: Project,
	cwd: string,
	relative = "",
): Effect.Effect<void, Error, FileSystem.FileSystem | Path.Path> {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const source = path.join(project.dir, relative);
		if (!relative || includes(project.members, relative)) {
			yield* copyManifest(source, path.join(cwd, relative));
		}
		for (const name of yield* fs.readDirectory(source)) {
			if (excluded.has(name)) continue;
			const child = relative ? relative + "/" + name : name;
			if (!project.members.some((rule) => !rule.negate && rule.match(child, true))) continue;
			const file = path.join(source, name);
			if (file !== cwd && (yield* fs.lstat(file)).type === "Directory")
				yield* copyManifests(project, cwd, child);
		}
	});
}
