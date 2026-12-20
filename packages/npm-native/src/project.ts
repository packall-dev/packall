import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { formatSelector } from "@packall/core";
import { NpmEcosystem, parseLockfile } from "@packall/npm";
import type { Input, Manager } from "./manager.js";
import { lockNames, managers, ManagerRunner } from "./manager.js";
import { parseUpm } from "./upm.js";

const projectInfo = Schema.decodeUnknownEffect(
	Schema.fromJsonString(
		Schema.Struct({
			packageManager: Schema.optional(Schema.String),
			workspaces: Schema.optional(Schema.Unknown),
		}),
	),
);

function reserved(arg: string) {
	if (!/^(?:--[a-zA-Z0-9][\w.-]*(?:=[^\r\n]*)?|-[a-zA-Z])$/.test(arg)) return true;
	const name = arg
		.split("=")[0]
		?.toLowerCase()
		.replace(/^--(?:config\.)?(?:no-)?/, "")
		.replaceAll("_", "-");
	return (
		/^-[CghvV]$/.test(arg) ||
		[
			"dry-run",
			"dryrun",
			"help",
			"version",
			"check",
			"lockfile-check",
			"save",
			"write",
			"frozen-lockfile",
			"frozenlockfile",
			"immutable",
			"prefix",
			"cwd",
			"dir",
			"directory",
			"global",
			"location",
			"modules-dir",
			"virtual-store-dir",
			"lockfile-dir",
			"lockfile",
			"lockfile-only",
			"package-lock",
			"package-lock-only",
			"save-text-lockfile",
			"scripts",
			"ignore-scripts",
			"script-shell",
			"pnpmfile",
			"global-pnpmfile",
			"config",
			"userconfig",
			"globalconfig",
			"allow-build",
			"trust",
			"outdir",
			"output",
			"save-lockfile",
			"use-lockfile",
			"lockfile-path",
			"workspace-dir",
			"ignorescripts",
		].includes(name ?? "")
	);
}

function fromManifest(value: string) {
	const name = value.split("@")[0];
	const manager = managers.find((m) => m === name);
	return manager
		? Effect.succeed(manager)
		: Effect.fail(new Error("Unsupported packageManager. Set manager explicitly."));
}

function readInfo(file: string) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		if (!(yield* fs.exists(file))) return undefined;
		return yield* projectInfo(yield* fs.readFileString(file));
	});
}

function selectManager(
	explicit: Manager | undefined,
	declared: string | undefined,
	locks: readonly Manager[],
) {
	if (explicit) return Effect.succeed(explicit);
	if (declared) return fromManifest(declared);
	if (locks.length > 1) return Effect.fail(new Error("Multiple locks. Set manager explicitly."));
	return Effect.succeed(locks[0]);
}

function discover(start: string, explicit: Manager | undefined) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		let manager = explicit;
		for (let dir = start; ; dir = path.dirname(dir)) {
			const file = path.join(dir, "package.json");
			const info = yield* readInfo(file);
			const locks = yield* Effect.filter(managers, (m) =>
				fs.exists(path.join(dir, lockNames[m])),
			);
			manager = yield* selectManager(manager, info?.packageManager, locks);
			const workspace =
				Boolean(info?.workspaces) ||
				(yield* fs.exists(path.join(dir, "pnpm-workspace.yaml")));
			if (locks.length || workspace) return { dir, manager, workspace };
			if (path.dirname(dir) === dir) return { dir: start, manager, workspace: false };
		}
	});
}

function dependencies(input: Input) {
	const npm = new NpmEcosystem();
	const deps = new Map<string, string>();
	for (const { spec } of input.requests) {
		const parsed = npm.parseSpec(spec);
		if (parsed._tag !== "Parsed" || deps.has(parsed.spec.name))
			throw new Error("Use distinct npm package specs or one project path.");
		deps.set(parsed.spec.name, formatSelector(parsed.spec.selector));
	}
	return Object.fromEntries(deps);
}

function copyManifests(
	source: string,
	target: string,
	scratch = target,
): Effect.Effect<void, Error, FileSystem.FileSystem | Path.Path> {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		for (const name of yield* fs.readDirectory(source)) {
			if (
				path.join(source, name) === scratch ||
				name.startsWith(".") ||
				name === "node_modules"
			)
				continue;
			const file = path.join(source, name);
			const stat = yield* fs.lstat(file);
			if (stat.type === "Directory")
				yield* copyManifests(file, path.join(target, name), scratch);
			else if (stat.type === "File" && name === "package.json") {
				yield* fs.makeDirectory(target, { recursive: true });
				yield* fs.copyFile(file, path.join(target, name));
			}
		}
	});
}

function readTree(file: string, importer?: string) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const text = yield* fs.readFileString(file);
		return yield* Effect.try(() =>
			file.endsWith("upm.lock")
				? parseUpm(file, text)
				: parseLockfile(file, text, undefined, { importer }),
		);
	});
}

function choose(preferred: Manager | undefined) {
	return Effect.gen(function* () {
		const runner = yield* ManagerRunner;
		for (const manager of preferred ? [preferred] : managers)
			if (yield* runner.available(manager)) return manager;
		return yield* Effect.fail(
			new Error(
				"Install " +
					(preferred ?? "npm, pnpm, Bun or UPM") +
					" on PATH or select another manager.",
			),
		);
	});
}

function prepareProject(
	project: { dir: string; workspace: boolean },
	start: string,
	cwd: string,
	manager: Manager,
) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const { dir } = project;
		let importer;
		if (!(yield* fs.exists(path.join(start, "package.json"))))
			return yield* Effect.fail(new Error("Missing package.json."));
		if (dir !== start) {
			if (manager === "upm")
				return yield* Effect.fail(new Error("UPM workspace selection is unsupported."));
			importer = path.relative(dir, start).split(path.sep).join("/");
		}
		const workspace = path.join(dir, "pnpm-workspace.yaml");
		if (dir !== start || project.workspace) {
			yield* copyManifests(dir, cwd);
		} else yield* fs.copyFile(path.join(start, "package.json"), path.join(cwd, "package.json"));
		if (manager === "pnpm" && (yield* fs.exists(workspace)))
			yield* fs.copyFile(workspace, path.join(cwd, "pnpm-workspace.yaml"));
		return importer;
	});
}

function isProject(spec: string, absolute: boolean) {
	return (
		spec === "." ||
		spec.startsWith("./") ||
		spec.startsWith("../") ||
		absolute ||
		spec === "package.json"
	);
}
function pinned(file: string, manager: Manager, settings: Input["settings"]) {
	if ((settings.manager && settings.manager !== manager) || settings.arg.length)
		return Effect.fail(
			new Error("A lockfile is already pinned. Remove manager overrides and arguments."),
		);
	return readTree(file);
}

export function resolveProject(input: Input) {
	return Effect.gen(function* () {
		const path = yield* Path.Path;
		if (input.settings.arg.some(reserved))
			return yield* Effect.fail(
				new Error(
					"Use flags only, with --key=value for values. Workspace, script and lock generation options are reserved.",
				),
			);
		const spec = input.requests[0]?.spec ?? "";
		const file = path.resolve(spec);
		const pathInput = isProject(spec, path.isAbsolute(spec));
		const direct = managers.find(
			(m) => lockNames[m] === (pathInput ? path.basename(file) : spec),
		);
		const project = pathInput || direct !== undefined;
		if (project && input.requests.length !== 1)
			return yield* Effect.fail(new Error("Supply one project per registration."));
		if (direct) return yield* pinned(file, direct, input.settings);
		return yield* generate(input, project ? file : undefined);
	});
}

function generate(input: Input, file: string | undefined) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const runner = yield* ManagerRunner;
		const { manager: explicit, arg } = input.settings;
		const start =
			file === undefined
				? path.resolve(".")
				: path.basename(file) === "package.json"
					? path.dirname(file)
					: file;
		const detected = yield* discover(start, explicit);
		const manager = yield* choose(detected.manager);
		const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "packall-npm-" });
		const lock = lockNames[manager];
		let importer;
		if (file !== undefined) {
			importer = yield* prepareProject(detected, start, cwd, manager);
		} else {
			const deps = yield* Effect.try(() => dependencies(input));
			yield* fs.writeFileString(
				path.join(cwd, "package.json"),
				JSON.stringify({ private: true, dependencies: deps }),
			);
		}
		input.emit({ kind: "progress", message: "Resolving with " + manager });
		yield* runner.lock({ manager, cwd, args: arg, signal: input.signal });
		return yield* readTree(path.join(cwd, lock), importer);
	});
}
