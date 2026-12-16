import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { createArchive } from "./archive.js";
import { checkView, linkOrCopy, prepareOutputDir, topLevelEntries } from "./bundle.js";
import type { OutputChecks } from "./bundle.js";
import {
	checkAliases,
	checkDestinations,
	checkRelative,
	checkStagedFiles,
} from "./destinations.js";
import { downloadAll } from "./download.js";
import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { ecosystemOf } from "./ecosystem/ecosystems.js";
import { Layout } from "./enums/layout.js";
import { OutputError } from "./errors.js";
import { verifyWithEvidence } from "./integrity.js";
import type { Inventory, StagedFile } from "./inventory.js";
import { captureDistributions, planInventories } from "./inventory.js";
import {
	FILE_REPORT,
	importGuide,
	indexFiles,
	MANIFEST_FILE,
	perSpecArchiveName,
	README_FILE,
	singleArchiveName,
} from "./layout.js";
import { defaultBundleOptions } from "./options.js";
import * as Progress from "./progress.js";
import { checkProjection, projectInventories } from "./projection.js";
import type { Resolution } from "./resolve.js";
import { indexPackages } from "./resolve.js";

type Manager = {
	readonly inventory: Inventory;
	readonly bytes: ReadonlyMap<string, Uint8Array>;
};

type Options = {
	readonly managers: readonly Manager[];
	readonly engine?: {
		readonly resolution: Resolution;
		readonly ecosystems: Ecosystems;
		readonly requestIds: readonly number[];
	};
	readonly layout: Layout;
	readonly outDir: string;
	readonly archiveName?: string;
	readonly force: boolean;
	/** Producer recorded in the bundle. Defaults to `packall`.
	 * @since next
	 */
	readonly toolName?: string | undefined;
	readonly toolVersion: string;
};

type Projection = ReturnType<typeof projectInventories>[number];

function archiveNameFor(target: Projection["target"], options: Options) {
	if (!target)
		return options.layout === Layout.Single
			? singleArchiveName(options.archiveName)
			: undefined;
	const { registration, name, version } = target;
	const ecosystems = options.engine?.ecosystems;
	if (ecosystems?.of(registration)) {
		return perSpecArchiveName({ ecosystem: registration, name, version }, ecosystems);
	}
	return `${registration}+${name}@${version}.tgz`;
}

function projectFiles(options: Options, windows: boolean) {
	const { engine, managers, layout } = options;
	const plans = engine
		? planInventories(engine.resolution, engine.ecosystems, engine.requestIds)
		: [];
	const inventories = [...plans, ...managers.map((manager) => manager.inventory)];
	const projections = projectInventories(inventories, layout, false);
	const byId = engine && indexPackages(engine.resolution);
	const views = projections.map(({ target, packages, files }) => {
		const archive = archiveNameFor(target, options);
		if (archive !== undefined) checkRelative(archive, true, windows);
		const registrations = new Set(files.map((file) => file.registration));
		const included = packages.flatMap(({ registration, instance }) => {
			const pkg = byId?.get(instance.id);
			return pkg?.ecosystem === registration ? [pkg] : [];
		});
		const nested = registrations.size > 1;
		const indexes =
			engine && layout !== Layout.Flat ? indexFiles(included, engine.ecosystems, nested) : [];
		const paths = checkProjection(files, [...indexes, { path: FILE_REPORT }], windows).filter(
			(file) => file !== MANIFEST_FILE,
		);
		const sections = Array.from(registrations, (registration) => {
			const directory = nested ? registration : undefined;
			const manager = managers.find((entry) => entry.inventory.registration === registration);
			if (manager)
				return {
					...(manager.inventory.guide ?? {
						contents: `Files prepared by ${registration}.`,
						instructions: `Keep the files together and use ${registration} to import them offline.`,
					}),
					directory,
				};
			if (!engine) throw new OutputError("inventory", "missing engine");
			const count = included.filter((pkg) => pkg.ecosystem === registration).length;
			return {
				...ecosystemOf(registration, engine.ecosystems).importGuide(
					layout,
					count,
					directory,
					FILE_REPORT,
				),
				directory,
			};
		});
		return { archive, files, paths, indexes, sections };
	});
	const archives = views.flatMap((view) => (view.archive === undefined ? [] : [view.archive]));
	checkDestinations(archives, windows);
	const destinations = archives.length ? archives : views.flatMap((view) => view.paths);
	return {
		plans,
		views,
		outputs: destinations.map((file) => ({ file })),
		otherReport: MANIFEST_FILE,
	};
}

const stageManager = (manager: Manager, dir: string) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const staged = new Map<string, StagedFile>();
		if (manager.bytes.size !== manager.inventory.payloads.length)
			return yield* Effect.fail(new OutputError(dir, "unexpected payload count"));
		yield* fs.makeDirectory(dir, { recursive: true });
		for (const payload of manager.inventory.payloads) {
			const bytes = manager.bytes.get(payload.id);
			if (!bytes) return yield* Effect.fail(new OutputError(dir, "missing payload"));
			const verification = yield* verifyWithEvidence(bytes, payload.hashes);
			if (verification._tag === "Mismatch")
				return yield* Effect.fail(new OutputError(dir, "payload checksum mismatch"));
			if (verification._tag === "Unverifiable") {
				// The verifier's reason may include the original hash evidence.
				const reason = payload.hashes.length ? "unsupported checksum" : "no checksum";
				yield* Progress.emit({
					_tag: "Warning",
					message: `${manager.inventory.registration} file ${staged.size + 1} could not be verified (${reason})`,
				});
			}
			const file = path.join(dir, String(staged.size));
			yield* fs.writeFile(file, bytes, { flag: "wx" });
			staged.set(payload.id, { path: file, bytes: bytes.byteLength, verification });
		}
		yield* checkStagedFiles(dir, staged.values());
		return staged;
	});

type View = ReturnType<typeof projectFiles>["views"][number];

const writeView = (
	view: View,
	options: Options,
	dir: string,
	staged: ReadonlyMap<string, ReadonlyMap<string, StagedFile>>,
) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		yield* fs.makeDirectory(dir, { recursive: true });
		const files = [];
		for (const { registration, payload, path: relative } of view.files) {
			const file = staged.get(registration)?.get(payload.id);
			if (!file) return yield* Effect.fail(new OutputError(dir, "missing staged file"));
			const target = path.join(dir, ...relative.split("/"));
			yield* fs.makeDirectory(path.dirname(target), { recursive: true });
			yield* linkOrCopy(file.path, target);
			files.push({
				registration,
				path: relative,
				bytes: file.bytes,
				verified: file.verification._tag === "Verified",
			});
		}
		for (const file of view.indexes) {
			const target = path.join(dir, ...file.path.split("/"));
			yield* fs.makeDirectory(path.dirname(target), { recursive: true });
			yield* fs.writeFileString(target, file.contents, { flag: "wx" });
		}
		const toolVersion = options.toolVersion;
		const guide = importGuide({
			sections: view.sections,
			toolName: options.toolName,
			toolVersion,
			createdAt: new Date().toISOString(),
			fileReport: FILE_REPORT,
		});
		yield* fs.writeFileString(path.join(dir, README_FILE), guide, { flag: "wx" });
		yield* fs.writeFileString(
			path.join(dir, FILE_REPORT),
			JSON.stringify({ toolVersion, files }, null, 2) + "\n",
			{ flag: "wx" },
		);
		if (view.archive !== undefined) {
			const archive = yield* createArchive({
				cwd: dir,
				entries: yield* topLevelEntries(dir),
				outPath: path.join(options.outDir, view.archive),
			});
			return archive.path;
		}
		yield* fs.copy(dir, options.outDir, { overwrite: true });
		return options.outDir;
	});

const writeFiles = (options: Options, plan: ReturnType<typeof projectFiles>) =>
	Effect.scoped(
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem;
			const path = yield* Path.Path;
			yield* prepareOutputDir(plan, options);
			const root = yield* fs.makeTempDirectoryScoped({ prefix: "packall-" });
			for (const view of plan.views) yield* checkAliases(root, view.paths);
			const staged = new Map<string, ReadonlyMap<string, StagedFile>>();
			for (const [i, manager] of options.managers.entries()) {
				staged.set(
					manager.inventory.registration,
					yield* stageManager(manager, path.join(root, String(i))),
				);
			}
			if (options.engine) {
				const { resolution, ecosystems } = options.engine;
				const report = yield* downloadAll(resolution.packages, path.join(root, "engine"), {
					plans: plan.plans,
					ecosystems,
					concurrency: defaultBundleOptions.concurrency,
					verifyIntegrity: true,
				});
				yield* checkStagedFiles(root, report.staged.values());
				for (const inventory of plan.plans)
					staged.set(inventory.registration, report.staged);
			}
			yield* fs.makeDirectory(options.outDir, { recursive: true });
			return yield* Effect.forEach(plan.views, (view, i) =>
				writeView(view, options, path.join(root, "outputs", String(i)), staged),
			);
		}),
	);

/**
 * Plans a file report and import guide for a mixture of engine and manager results.
 * Manager bytes are keyed by payload ID and needed only when running write.
 * Hosts can reject generated paths, indexes and guide sections by throwing
 * from the text check. A file report has no manifest to check.
 * A projection error throws before any output is written.
 * @since next
 */
export function prepareFileBundle(input: Options, windows = false, checks?: OutputChecks) {
	// A wider bundle context may carry skip or overwrite sets. This writer
	// publishes every projected file and supports only the force flag.
	const {
		managers,
		engine: source,
		layout,
		outDir,
		archiveName,
		force,
		toolName,
		toolVersion,
	} = input;
	const engine = source && {
		resolution: captureDistributions(source.resolution),
		ecosystems: source.ecosystems,
		requestIds: source.requestIds,
	};
	const options = { managers, engine, layout, outDir, archiveName, force, toolName, toolVersion };
	const plan = projectFiles(options, windows);
	for (const view of plan.views) {
		checkView(checks, view);
		for (const section of view.sections) {
			checks?.check(section.contents);
			checks?.check(section.instructions);
		}
	}
	const files = plan.views.flatMap(({ archive, files: references }) =>
		references.map(({ registration, path }) => ({ registration, path, archive })),
	);
	return { files, write: writeFiles(options, plan) };
}
