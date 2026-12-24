import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { formatSelector } from "@packall/core";
import { NpmEcosystem, parseLockfile } from "@packall/npm";
import type { Input, Manager } from "./manager.js";
import { inputNames, lockNameByManager, managers, ManagerRunner } from "./manager.js";
import { parseUpm } from "./upm.js";
import {
	copyManifests,
	copyPnpmWorkspace,
	copyRouting,
	enclosingWorkspace,
	projectAt,
	rejectPnpmHooks,
} from "./workspace.js";
import type { Project } from "./workspace.js";

const reservedFlags = [
	"dry-run",
	"help",
	"version",
	"check",
	"lockfile-check",
	"save",
	"write",
	"frozen-lockfile",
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
].map((name) => name.replaceAll("-", ""));

function reserved(arg: string) {
	if (!/^(?:--[a-zA-Z0-9][\w.-]*(?:=[^\r\n]*)?|-[a-zA-Z])$/.test(arg)) return true;
	const [flag = ""] = arg.split("=");
	if (!flag.startsWith("--")) return /[CLHSghvV]/.test(flag);
	// npm and pnpm also expand one-letter flags after `--`, so `--aC=x` changes the directory.
	if (/^--(?=.*[CLHSghv])[acdfghilmnpqrsvwyBCDEFHLOPS]+$/.test(flag)) return true;
	// pnpm reads `lockfileDir`, `lockfile.dir` and `lockfile_dir` after `--config.` as one key.
	const name = flag
		.toLowerCase()
		.replace(/^--(?:config\.|no-)*/, "")
		.replace(/[-_.]/g, "");
	// npm accepts any unambiguous prefix, so `--prefi` means `--prefix`.
	return name !== "workspace" && reservedFlags.some((full) => full.startsWith(name));
}

function discover(start: string, explicit: Manager | undefined) {
	return Effect.gen(function* () {
		const local = yield* projectAt(start, explicit);
		const parent =
			local.locks.length || local.members.length
				? undefined
				: yield* enclosingWorkspace(start, local.declared);
		const project = parent ?? local;
		if (!project.declared && project.locks.length > 1)
			return yield* Effect.fail(new Error("Multiple locks. Set manager explicitly."));
		const manager = managers.find((m) => m === project.hint);
		if (project.hint !== undefined && !manager)
			return yield* Effect.fail(
				new Error(
					`This project uses ${project.hint}, which is unsupported. Set manager to npm, pnpm, bun or upm to resolve it fresh.`,
				),
			);
		return { ...project, manager };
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

// Keep the thrown error so the plugin's own messages reach the warning.
const attempt = <A>(evaluate: () => A) =>
	Effect.try({
		try: evaluate,
		catch: (error) => (error instanceof Error ? error : new Error(String(error))),
	});

function readTree(file: string, importer?: string) {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const text = yield* fs.readFileString(file);
		return yield* attempt(() =>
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

function prepareProject(project: Project, start: string, cwd: string, manager: Manager) {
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
		yield* copyManifests(project, cwd, manager);
		if (manager === "pnpm") {
			yield* rejectPnpmHooks(dir);
			yield* copyPnpmWorkspace(dir, cwd);
		}
		return importer;
	});
}

function isProject(spec: string, absolute: boolean) {
	return /^\.{1,2}(?:$|[\\/])/.test(spec) || absolute || spec === "package.json";
}

function pinned(file: string, manager: Manager, settings: Input["settings"]) {
	if ((settings.manager && settings.manager !== manager) || settings.arg.length)
		return Effect.fail(
			new Error("A lockfile is already pinned. Remove manager overrides and arguments."),
		);
	return readTree(file);
}

function checkArgs(args: readonly string[]) {
	if (!args.some(reserved)) return Effect.void;
	return Effect.fail(
		new Error(
			"Use flags only, with --key=value for values. Workspace, script and lock generation options are reserved.",
		),
	);
}

function lockOwner(name: string) {
	if (name === "yarn.lock")
		return Effect.fail(
			new Error("yarn.lock is unsupported. Pass an npm, pnpm, Bun or UPM lockfile."),
		);
	return Effect.succeed(managers.find((m) => inputNames(m).includes(name)));
}

export function resolveProject(input: Input) {
	return Effect.gen(function* () {
		const path = yield* Path.Path;
		yield* checkArgs(input.settings.arg);
		const spec = input.requests[0]?.spec ?? "";
		const file = path.resolve(spec);
		const pathInput = isProject(spec, path.isAbsolute(spec));
		const direct = yield* lockOwner(pathInput ? path.basename(file) : spec);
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
		if (
			file !== undefined &&
			manager === "pnpm" &&
			!detected.manager &&
			detected.members.length
		)
			return yield* Effect.fail(
				new Error(
					"This workspace only declares package.json members. Choose npm or Bun, or add pnpm-workspace.yaml.",
				),
			);
		const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "packall-npm-" });
		const lock = lockNameByManager[manager];
		let importer;
		if (file !== undefined) {
			importer = yield* prepareProject(detected, start, cwd, manager);
		} else {
			const deps = yield* attempt(() => dependencies(input));
			yield* fs.writeFileString(
				path.join(cwd, "package.json"),
				JSON.stringify({ private: true, dependencies: deps }),
			);
		}
		yield* copyRouting(file === undefined ? start : detected.dir, cwd);
		input.emit({ kind: "progress", message: "Resolving with " + manager });
		yield* runner.lock({ manager, cwd, args: arg, signal: input.signal });
		return yield* readTree(path.join(cwd, lock), importer);
	});
}
