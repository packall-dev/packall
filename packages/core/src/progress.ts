/**
 * Progress reporting.
 *
 * The engine emits structured events; it never writes to a terminal. That
 * separation is what lets the CLI draw a live TTY view, CI print plain lines,
 * and the test suite assert on an array of events without any of them
 * interfering with each other.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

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
			readonly name: string;
			readonly version: string;
			/** Running count of resolved packages, for a live counter. */
			readonly resolvedCount: number;
			/** Packages still queued for resolution. */
			readonly pendingCount: number;
	  }
	/** A tarball download started. */
	| { readonly _tag: "DownloadStarted"; readonly name: string; readonly version: string }
	/** A tarball download finished. */
	| {
			readonly _tag: "DownloadCompleted";
			readonly name: string;
			readonly version: string;
			readonly bytes: number;
			readonly completedCount: number;
			readonly totalCount: number;
	  }
	/** A download failed and will be retried. */
	| {
			readonly _tag: "DownloadRetrying";
			readonly name: string;
			readonly version: string;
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
