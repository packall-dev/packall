import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Minimatch } from "minimatch";
import { parse } from "yaml";

import type { Manager } from "./manager.js";
import { inputNames, managers } from "./manager.js";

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

// pnpm applies `<<` merge keys, which `parse` ignores by default.
const parseWorkspace = (text: string): unknown => parse(text, { merge: true }) ?? {};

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
		return yield* Effect.try(() =>
			compile(decodeWorkspace(parseWorkspace(yaml)).packages ?? []),
		);
	});
}

// Yarn is detected so that its projects are refused, and is last so a supported lock leads.
const lockOwners = [...managers, "yarn"] as const;
type LockOwner = (typeof lockOwners)[number];

function alternateManager(declared: string | undefined, locks: readonly LockOwner[]) {
	if (declared) return undefined;
	if (locks[0] === "yarn") return "pnpm";
	if (locks.length < 2 || !locks.includes("pnpm")) return undefined;
	return locks[0] === "pnpm" ? locks[1] : "pnpm";
}

function readProjectInfo(file: string) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		if (!(yield* fs.exists(file))) return undefined;
		return yield* projectInfo(yield* fs.readFileString(file));
	});
}

function locksIn(dir: string) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		return yield* Effect.filter(lockOwners, (owner) =>
			Effect.map(
				Effect.forEach(owner === "yarn" ? ["yarn.lock"] : inputNames(owner), (name) =>
					fs.exists(path.join(dir, name)),
				),
				(found) => found.includes(true),
			),
		);
	});
}

export function projectAt(dir: string, preferred: string | undefined) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const manifest = path.join(dir, "package.json");
		const info = yield* readProjectInfo(manifest);
		const workspace = path.join(dir, "pnpm-workspace.yaml");
		const locks = yield* locksIn(dir);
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

function* strings(value: unknown): Generator<string> {
	if (typeof value === "string") yield value;
	else if (isRecord(value)) for (const entry of Object.values(value)) yield* strings(entry);
}

const dependencyFields = [
	"dependencies",
	"devDependencies",
	"optionalDependencies",
	"peerDependencies",
] as const;
const pathPrefix = /^(?:file:|link:|portal:|\.|~[\\/]|[\\/]|[a-z]:)/i;
const remote = /^(?:(?:git\+)?[a-z]+:|[^@\s/]+@[^:\s/]+:)/i;
const tarballName = /\.(?:tgz|tar\.gz|tar)$/i;

/** hosted-git-info's `user/repo` test: one slash before any `#`, and no space, `@` or `:`. */
function isGitHubShorthand(spec: string) {
	const [path = ""] = spec.split("#");
	const parts = path.split("/");
	return parts.length === 2 && parts.every(Boolean) && !/[\s@:\\]/.test(path);
}

// npm-package-arg's order: a path prefix, then remote and hosted forms, then any slash or
// tarball name. A backslash counts as a slash, as it does for npm on Windows.
const isLocal = (spec: string) =>
	pathPrefix.test(spec) ||
	(!remote.test(spec) &&
		!isGitHubShorthand(spec) &&
		(/[\\/]/.test(spec) || tarballName.test(spec)));

function overridesFor(data: Record<string, unknown>, manager: Manager, fromWorkspaceFile: boolean) {
	const pnpm = isRecord(data.pnpm) ? data.pnpm.overrides : undefined;
	if (manager === "npm") return [data.overrides];
	if (manager === "bun") return [data.overrides, data.resolutions];
	if (manager === "pnpm") return fromWorkspaceFile ? [data.overrides] : [pnpm, data.resolutions];
	return [data.overrides, data.resolutions, pnpm];
}

// Only npm's lockfile reader follows a local package's registry dependencies.
const localAdvice = (manager: Manager) =>
	manager === "npm"
		? "Pass the project's npm lockfile instead."
		: "Bundle the registry packages it depends on as separate specs.";

/** A fresh lock would omit these inputs, because the scratch copy cannot reproduce them. */
function unsupportedInput(
	data: Record<string, unknown>,
	manager: Manager,
	fromWorkspaceFile = false,
) {
	const fields = fromWorkspaceFile ? ["catalog", "catalogs"] : dependencyFields;
	const declared = fields.flatMap((field) => Array.from(strings(data[field])));
	// An override of `$name` reuses the direct dependency's spec, which `declared` checks.
	const overrides = overridesFor(data, manager, fromWorkspaceFile)
		.flatMap((value) => Array.from(strings(value)))
		.filter((spec) => !spec.startsWith("$"));
	for (const spec of [...declared, ...overrides])
		if (isLocal(spec))
			return `Local dependency ${spec} is unsupported when resolving fresh. ${localAdvice(manager)}`;
	const patches = [
		manager !== "npm" && data.patchedDependencies,
		manager === "pnpm" && isRecord(data.pnpm) && data.pnpm.patchedDependencies,
	];
	if (patches.some((value) => isRecord(value) && Object.keys(value).length))
		return "Patched dependencies are unsupported when resolving fresh. Pass the project's lockfile instead.";
	return undefined;
}

const routingKey = /^(?:registry|@[^\s:]+:registry|\/\/\S+)$/;

/** Copies the registry and per-host lines of `dir/.npmrc`, and no other setting. */
export function copyRouting(dir: string, cwd: string) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const file = path.join(dir, ".npmrc");
		if (!(yield* fs.exists(file))) return;
		const lines = (yield* fs.readFileString(file))
			.split(/\r?\n/)
			.filter(
				(line) => line.includes("=") && routingKey.test(line.split("=")[0]?.trim() ?? ""),
			);
		if (lines.length)
			yield* fs.writeFileString(path.join(cwd, ".npmrc"), lines.join("\n") + "\n");
	});
}

const hookSetting = /^\s*(?:global-)?pnpmfile\s*(?:\[\])?\s*=\s*\S/m;

function pnpmHooks(dir: string) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		for (const name of [".pnpmfile.cjs", ".pnpmfile.mjs"])
			if (yield* fs.exists(path.join(dir, name))) return name;
		const npmrc = path.join(dir, ".npmrc");
		if ((yield* fs.exists(npmrc)) && hookSetting.test(yield* fs.readFileString(npmrc)))
			return "The pnpmfile setting in .npmrc";
		return undefined;
	});
}

const settingError = (source: string) =>
	new Error(
		`${source} is unsupported when resolving fresh. Pass the project's lockfile instead.`,
	);

/** Hooks can change the graph, and the scratch directory does not get them. */
export function rejectPnpmHooks(dir: string) {
	return Effect.flatMap(pnpmHooks(dir), (source) =>
		source === undefined ? Effect.void : Effect.fail(settingError(source)),
	);
}

// Hooks can change the graph, and pnpm writes the lock into `lockfileDir` and runs hooks there.
const unsupportedSettings = ["pnpmfile", "globalPnpmfile", "lockfileDir"] as const;

export function copyPnpmWorkspace(dir: string, cwd: string) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const file = path.join(dir, "pnpm-workspace.yaml");
		if (!(yield* fs.exists(file))) return;
		const text = yield* fs.readFileString(file);
		const settings = yield* Effect.try(() => parseWorkspace(text));
		const setting = isRecord(settings) && unsupportedSettings.find((name) => settings[name]);
		if (setting)
			return yield* Effect.fail(
				settingError(`The ${setting} setting in pnpm-workspace.yaml`),
			);
		const unsupported = isRecord(settings)
			? unsupportedInput(settings, "pnpm", true)
			: undefined;
		if (unsupported !== undefined) return yield* Effect.fail(new Error(unsupported));
		// Write the checked text, since the file can change after it is read.
		yield* fs.writeFileString(path.join(cwd, "pnpm-workspace.yaml"), text);
	});
}

function copyManifest(source: string, target: string, manager: Manager) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const manifest = path.join(source, "package.json");
		if (!(yield* fs.exists(manifest)) || (yield* fs.lstat(manifest)).type !== "File") return;
		yield* fs.makeDirectory(target, { recursive: true });
		const text = yield* fs.readFileString(manifest);
		const data = yield* readManifest(text);
		const unsupported = unsupportedInput(data, manager);
		if (unsupported !== undefined) return yield* Effect.fail(new Error(unsupported));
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
