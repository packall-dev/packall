import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Minimatch } from "minimatch";
import { parse } from "yaml";

import type { Manager } from "./manager.js";
import { managers, lockNames } from "./manager.js";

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

export type Project = { dir: string; members: readonly Minimatch[] };

function includes(members: readonly Minimatch[], relative: string) {
	return (
		members.some((rule) => !rule.negate && rule.match(relative)) &&
		members.every((rule) => !rule.negate || rule.match(relative))
	);
}

function compile(globs: readonly string[]) {
	return globs.map(
		(glob) =>
			new Minimatch(glob.replace(/^(!?)\.\//, "$1").replace(/\/+$/, ""), {
				platform: "linux",
			}),
	);
}

function workspaceMembers(
	file: string,
	manager: string | undefined,
	entries: readonly string[] | typeof workspaceFile.Type = [],
) {
	return Effect.gen(function* () {
		if (manager !== "pnpm") {
			const globs = "length" in entries ? entries : entries.packages;
			return yield* Effect.try(() => compile(globs ?? []));
		}
		const fs = yield* FileSystem.FileSystem;
		if (!(yield* fs.exists(file))) return [];
		const yaml = yield* fs.readFileString(file);
		return yield* Effect.try(() => compile(decodeWorkspace(parse(yaml) ?? {}).packages ?? []));
	});
}

function alternateManager(declared: string | undefined, locks: readonly Manager[]) {
	if (declared || locks.length < 2 || !locks.includes("pnpm")) return undefined;
	return locks[0] === "pnpm" ? locks[1] : "pnpm";
}

function readProjectInfo(file: string) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		if (!(yield* fs.exists(file))) return undefined;
		return yield* projectInfo(yield* fs.readFileString(file));
	});
}

export function projectAt(dir: string, preferred: string | undefined) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const manifest = path.join(dir, "package.json");
		const info = yield* readProjectInfo(manifest);
		const workspace = path.join(dir, "pnpm-workspace.yaml");
		const locks = yield* Effect.filter(managers, (m) =>
			fs.exists(path.join(dir, lockNames[m])),
		);
		const declared = preferred ?? info?.packageManager;
		const hint =
			declared?.split("@")[0] ??
			locks[0] ??
			((yield* fs.exists(workspace)) ? "pnpm" : undefined);
		const members = yield* workspaceMembers(workspace, hint, info?.workspaces);
		// Check both declarations independently before rejecting a member's ambiguous locks.
		const alternate = alternateManager(declared, locks);
		const otherMembers = alternate
			? yield* workspaceMembers(workspace, alternate, info?.workspaces)
			: [];
		return { dir, declared, locks, hint, members, otherMembers };
	});
}

export function enclosingWorkspace(start: string, preferred: string | undefined) {
	return Effect.gen(function* () {
		const path = yield* Path.Path;
		for (let dir = path.dirname(start); dir !== start; dir = path.dirname(dir)) {
			const project = yield* projectAt(dir, preferred);
			const relative = path.relative(dir, start).split(path.sep).join("/");
			if (includes(project.members, relative) || includes(project.otherMembers, relative))
				return project;
			if (path.dirname(dir) === dir) break;
		}
		return undefined;
	});
}

const excluded = new Set(["node_modules", ".git", ".hg", ".svn"]);

const readManifest = Schema.decodeUnknownEffect(
	Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

function copyManifest(source: string, target: string, manager: Manager) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const manifest = path.join(source, "package.json");
		if (!(yield* fs.exists(manifest)) || (yield* fs.lstat(manifest)).type !== "File") return;
		yield* fs.makeDirectory(target, { recursive: true });
		const text = yield* fs.readFileString(manifest);
		const data = yield* readManifest(text);
		const { packageManager, ...rest } = data;
		// A manager shim can refuse a project that declares a different tool.
		const conflict =
			typeof packageManager === "string" && packageManager.split("@")[0] !== manager;
		yield* fs.writeFileString(
			path.join(target, "package.json"),
			conflict ? JSON.stringify(rest) : text,
		);
	});
}

export function copyManifests(project: Project, cwd: string, manager: Manager) {
	return Effect.gen(function* () {
		yield* copyManifest(project.dir, cwd, manager);
		if (project.members.length) yield* copyMembers(project, cwd, manager, "");
	});
}

function copyMembers(
	project: Project,
	cwd: string,
	manager: Manager,
	relative: string,
): Effect.Effect<void, Error, FileSystem.FileSystem | Path.Path> {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const source = path.join(project.dir, relative);
		if (includes(project.members, relative)) {
			yield* copyManifest(source, path.join(cwd, relative), manager);
		}

		for (const name of yield* fs.readDirectory(source)) {
			if (excluded.has(name)) continue;
			const child = relative ? relative + "/" + name : name;
			if (!project.members.some((rule) => !rule.negate && rule.match(child, true))) continue;
			const file = path.join(source, name);
			if (file !== cwd && (yield* fs.lstat(file)).type === "Directory")
				yield* copyMembers(project, cwd, manager, child);
		}
	});
}
