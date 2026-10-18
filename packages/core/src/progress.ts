import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { formatPackage } from "./ecosystem/ecosystems.js";
import type { Phase } from "./enums/phase.js";

/** A structured progress event. */
export type ProgressEvent =
	/** A phase began. `total` is set only when it is known up front. */
	| { readonly _tag: "PhaseStarted"; readonly phase: Phase; readonly total?: number | undefined }
	/** A phase finished. */
	| { readonly _tag: "PhaseCompleted"; readonly phase: Phase }
	/** The resolver discovered a package that has to be included. */
	| {
			readonly _tag: "PackageResolved";
			/** The id of the package's ecosystem. */
			readonly ecosystem: string;
			readonly name: string;
			readonly version: string;
			/** The package as the run prints it: `formatPackage` applied to it. */
			readonly label: string;
			/** Running count of resolved packages, for a live counter. */
			readonly resolvedCount: number;
			/** Packages still queued for resolution. */
			readonly pendingCount: number;
	  }
	/** A tarball download started. */
	| {
			readonly _tag: "DownloadStarted";
			/** The id of the package's ecosystem. */
			readonly ecosystem: string;
			readonly name: string;
			readonly version: string;
			/** The package as the run prints it: `formatPackage` applied to it. */
			readonly label: string;
	  }
	/** A tarball download finished. */
	| {
			readonly _tag: "DownloadCompleted";
			/** The id of the package's ecosystem. */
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
			/** The id of the package's ecosystem. */
			readonly ecosystem: string;
			readonly name: string;
			readonly version: string;
			/** The package as the run prints it: `formatPackage` applied to it. */
			readonly label: string;
			readonly attempt: number;
			readonly reason: string;
	  }
	/** An archive is being written. */
	| { readonly _tag: "ArchiveStarted"; readonly path: string; readonly entryCount: number }
	/** An archive finished. */
	| { readonly _tag: "ArchiveCompleted"; readonly path: string; readonly bytes: number }
	/** Something noteworthy but non-fatal, e.g. a deprecated package. */
	| { readonly _tag: "Warning"; readonly message: string };

export declare namespace Progress {
	/** The reporting sink. */
	export type Service = {
		readonly emit: (event: ProgressEvent) => Effect.Effect<void>;
	};
}

/** Service tag for progress reporting. */
export class Progress extends Context.Service<Progress, Progress.Service>()(
	"@packall/core/Progress",
) {}

/** Emits an event to whichever reporter is installed. */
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

/**
 * Discards every event.
 *
 * The default for library consumers and for tests that do not care about
 * progress — silence should never require ceremony.
 */
export const layerSilent: Layer.Layer<Progress> = Layer.succeed(Progress)({
	emit: () => Effect.void,
});

/** Sends every event to a callback. Used by the CLI renderer. */
export const layerCallback = (onEvent: (event: ProgressEvent) => void): Layer.Layer<Progress> =>
	Layer.succeed(Progress)({
		emit: (event) => Effect.sync(() => onEvent(event)),
	});

/**
 * Accumulates every event into a `Ref`, for assertions.
 *
 * Returned as `{ layer, events }` so a test can provide the layer and then read
 * the transcript afterwards.
 */
export const makeCollector = Effect.gen(function* () {
	const ref = yield* Ref.make<ReadonlyArray<ProgressEvent>>([]);
	const layer = Layer.succeed(Progress)({
		emit: (event: ProgressEvent) => Ref.update(ref, (events) => [...events, event]),
	});
	return { layer, events: Ref.get(ref) } as const;
});
