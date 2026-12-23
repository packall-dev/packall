import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { formatPackage } from "./ecosystem/ecosystems.js";
import type { Phase } from "./enums/phase.js";

export type ProgressEvent =
	/** `total` is set only when it is known up front. */
	| { readonly _tag: "PhaseStarted"; readonly phase: Phase; readonly total?: number | undefined }
	| { readonly _tag: "PhaseCompleted"; readonly phase: Phase }
	| {
			readonly _tag: "PackageResolved";
			readonly ecosystem: string;
			readonly name: string;
			readonly version: string;
			/** The package as the run prints it: `formatPackage` applied to it. */
			readonly label: string;
			readonly resolvedCount: number;
			readonly pendingCount: number;
	  }
	/** Emitted once before downloading the package's files. */
	| {
			readonly _tag: "DownloadStarted";
			readonly ecosystem: string;
			readonly name: string;
			readonly version: string;
			/** The package as the run prints it: `formatPackage` applied to it. */
			readonly label: string;
	  }
	/** Emitted after every file of the package has been downloaded and staged. */
	| {
			readonly _tag: "DownloadCompleted";
			readonly ecosystem: string;
			readonly name: string;
			readonly version: string;
			/** The package as the run prints it: `formatPackage` applied to it. */
			readonly label: string;
			readonly bytes: number;
			readonly completedCount: number;
			readonly totalCount: number;
	  }
	/** A download failed and will be retried. */
	| {
			readonly _tag: "DownloadRetrying";
			readonly ecosystem: string;
			readonly name: string;
			readonly version: string;
			/** The package as the run prints it: `formatPackage` applied to it. */
			readonly label: string;
			readonly attempt: number;
			readonly reason: string;
	  }
	| { readonly _tag: "ArchiveStarted"; readonly path: string; readonly entryCount: number }
	| { readonly _tag: "ArchiveCompleted"; readonly path: string; readonly bytes: number }
	/** Something noteworthy but non-fatal, e.g. a deprecated package. */
	| { readonly _tag: "Warning"; readonly message: string };

export declare namespace Progress {
	export type Service = {
		readonly emit: (event: ProgressEvent) => Effect.Effect<void>;
	};
}

export class Progress extends Context.Service<Progress, Progress.Service>()(
	"@packall/core/Progress",
) {}

export const emit = (event: ProgressEvent): Effect.Effect<void, never, Progress> =>
	Effect.gen(function* () {
		const progress = yield* Progress;
		yield* progress.emit(event);
	});

/** The fields that name a package in an event, with the label the run prints for it. */
export const packageFields = (
	pkg: { readonly ecosystem: string; readonly name: string; readonly version: string },
	ecosystems: Ecosystems,
) => ({
	ecosystem: pkg.ecosystem,
	name: pkg.name,
	version: pkg.version,
	label: formatPackage(pkg, ecosystems),
});

export const layerSilent: Layer.Layer<Progress> = Layer.succeed(Progress)({
	emit: () => Effect.void,
});

export const layerCallback = (onEvent: (event: ProgressEvent) => void): Layer.Layer<Progress> =>
	Layer.succeed(Progress)({
		emit: (event) => Effect.sync(() => onEvent(event)),
	});

/** Accumulates every event into a `Ref`, for assertions: provide `layer`, then read `events`. */
export const makeCollector = Effect.gen(function* () {
	const ref = yield* Ref.make<ReadonlyArray<ProgressEvent>>([]);
	const layer = Layer.succeed(Progress)({
		emit: (event: ProgressEvent) => Ref.update(ref, (events) => [...events, event]),
	});
	return { layer, events: Ref.get(ref) } as const;
});
