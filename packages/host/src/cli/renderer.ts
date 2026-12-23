import type { Phase, ProgressEvent } from "@packall/core";
import { Phase as Phases } from "@packall/core";
import {
	bar,
	bytes as formatBytes,
	duration,
	eta,
	fit,
	pluralize,
	redactText,
	seconds,
} from "./format.js";

export declare namespace ProgressRenderer {
	/**
	 * Drives the animation between events, returning a function that stops it. Redrawing on a timer
	 * keeps the line moving through waits that emit no events, such as the preflight check against
	 * a registry that does not answer.
	 */
	export type Ticker = (tick: () => void, intervalMs: number) => () => void;

	export type Options = {
		/** Draw in place. Set from `stderr.isTTY`. */
		readonly interactive: boolean;
		/** Suppress everything except warnings. */
		readonly quiet: boolean;
		readonly write: (text: string) => void;
		readonly now?: (() => number) | undefined;
		readonly columns?: number | undefined;
		/** Minimum gap between redraws, to avoid spending the run repainting. */
		readonly frameIntervalMs?: number | undefined;
		/** How often the spinner advances while a phase is waiting. */
		readonly tickIntervalMs?: number | undefined;
		/**
		 * The preflight ceiling, so the waiting line can name what it is counting
		 * towards. `0` shows the elapsed time alone.
		 */
		readonly preflightTimeoutMs?: number | undefined;
		readonly ticker?: Ticker | undefined;
	};
}

const timerTicker: ProgressRenderer.Ticker = (tick, intervalMs) => {
	const handle = setInterval(tick, intervalMs);

	// Node's `unref` keeps an animation from holding a finished process open. A browser's
	// `setInterval` returns a plain number, and calling `.unref()` on it throws after the interval
	// is registered, which would leave the timer repainting for a dead run.
	if (typeof handle === "object" && typeof handle.unref === "function") handle.unref();

	return () => clearInterval(handle);
};

type PhaseState = {
	readonly resolved: number;
	readonly downloaded: number;
	readonly downloadTotal: number;
	readonly bytes: number;
	readonly current: string;
};

export class ProgressRenderer {
	private readonly options: Required<Omit<ProgressRenderer.Options, "write" | "now">> & {
		readonly write: (text: string) => void;
		readonly now: () => number;
	};

	private phase: Phase | "" = "";
	private phaseStartedAt = 0;
	/**
	 * `-Infinity`, not `0`, so the first frame is never throttled away when an injected clock
	 * starts below the frame interval.
	 */
	private lastFrameAt = Number.NEGATIVE_INFINITY;
	private lineIsDirty = false;
	/** Frames drawn by the timer; the spinner reads its glyph from this. */
	private ticks = 0;
	private stopTicking: (() => void) | undefined;
	private state: PhaseState = {
		resolved: 0,
		downloaded: 0,
		downloadTotal: 0,
		bytes: 0,
		current: "",
	};

	/** Warnings are held back and printed once at the end, not interleaved. */
	private readonly warnings: Array<string> = [];

	constructor(options: ProgressRenderer.Options) {
		this.options = {
			interactive: options.interactive,
			quiet: options.quiet,
			columns: options.columns ?? 80,
			frameIntervalMs: options.frameIntervalMs ?? 80,
			tickIntervalMs: options.tickIntervalMs ?? DEFAULT_TICK_INTERVAL,
			preflightTimeoutMs: options.preflightTimeoutMs ?? 0,
			ticker: options.ticker ?? timerTicker,
			write: options.write,
			now: options.now ?? (() => Date.now()),
		};
	}

	get collectedWarnings(): ReadonlyArray<string> {
		return this.warnings;
	}

	handle(event: ProgressEvent): void {
		switch (event._tag) {
			case "PhaseStarted": {
				this.stopTicker();
				this.endLine();
				this.phase = event.phase;
				this.phaseStartedAt = this.options.now();
				// Each phase draws its own first frame immediately.
				this.lastFrameAt = Number.NEGATIVE_INFINITY;
				// The previous phase's last package is not this phase's first one.
				this.state = { ...this.state, current: "" };
				if (event.phase === Phases.Download) {
					this.state = {
						...this.state,
						downloadTotal: event.total ?? 0,
						downloaded: 0,
						bytes: 0,
					};
				}
				this.announcePhase(event.phase, event.total);
				this.startTicker(event.phase);
				break;
			}

			case "PhaseCompleted": {
				this.stopTicker();
				this.endLine();
				this.summarizePhase(event.phase);
				break;
			}

			case "PackageResolved": {
				this.state = {
					...this.state,
					resolved: event.resolvedCount,
					current: event.label,
				};
				this.draw();
				break;
			}

			case "DownloadStarted": {
				this.state = { ...this.state, current: event.label };
				this.draw();
				break;
			}

			case "DownloadCompleted": {
				this.state = {
					...this.state,
					downloaded: event.completedCount,
					downloadTotal: event.totalCount,
					bytes: this.state.bytes + event.bytes,
					current: event.label,
				};
				this.draw(true);
				break;
			}

			case "DownloadRetrying": {
				// Retries interrupt the live line, because a silent pause looks like a hang.
				this.endLine();
				this.log(
					`  retrying ${event.label} (attempt ${event.attempt}) — ${redactText(event.reason)}`,
				);
				break;
			}

			case "ArchiveStarted": {
				this.state = { ...this.state, current: basename(event.path) };
				this.draw();
				break;
			}

			case "ArchiveCompleted": {
				this.endLine();
				this.log(`  ${basename(event.path)}  ${formatBytes(event.bytes)}`);
				break;
			}

			case "Warning": {
				this.warnings.push(event.message);
				break;
			}
		}
	}

	/**
	 * Stops the animation and clears any in-place line. Call it whether the run succeeded or
	 * failed: otherwise the line covers the start of the error and the timer repaints over it.
	 */
	finish(): void {
		this.stopTicker();
		this.endLine();
	}

	/** Advances the animation one frame. Public so a test can step it without a real timer. */
	tick(): void {
		this.ticks += 1;
		// Forced, because a tick means no event arrived to draw for.
		this.draw(true);
	}

	/* ---------------------------------------------------------------------- */

	/** `done` is excluded because there is nothing left to wait for. */
	private startTicker(phase: Phase): void {
		if (this.options.quiet || !this.options.interactive) return;
		if (!ANIMATED_PHASES.has(phase)) return;
		// Draws the first frame now rather than a tick from now.
		this.draw(true);
		this.stopTicking = this.options.ticker(() => this.tick(), this.options.tickIntervalMs);
	}

	private stopTicker(): void {
		this.stopTicking?.();
		this.stopTicking = undefined;
	}

	private announcePhase(phase: Phase, total: number | undefined): void {
		if (this.options.quiet) return;
		// Interactively, the live line already announces the preflight.
		if (phase === Phases.Preflight && this.options.interactive) return;
		const announce = announcementByPhase[phase];
		if (announce !== undefined) this.log(announce(total ?? 0));
	}

	private summarizePhase(phase: Phase): void {
		if (this.options.quiet) return;
		const elapsed = this.options.now() - this.phaseStartedAt;
		switch (phase) {
			case Phases.Resolve:
				this.log(
					`  resolved ${pluralize(this.state.resolved, "package")} in ${duration(elapsed)}`,
				);
				break;
			case Phases.Download:
				this.log(
					`  downloaded ${pluralize(this.state.downloaded, "package")}` +
						` (${formatBytes(this.state.bytes)}) in ${duration(elapsed)}`,
				);
				break;
			default:
				break;
		}
	}

	/** Throttled, except when `force` is set, so a phase's final frame always lands. */
	private draw(force = false): void {
		if (this.options.quiet) return;

		if (!this.options.interactive) {
			// One line per package would be thousands of lines in a CI log.
			return;
		}

		const now = this.options.now();
		if (!force && now - this.lastFrameAt < this.options.frameIntervalMs) return;
		this.lastFrameAt = now;

		this.options.write(`${CLEAR_LINE}${this.frame()}`);
		this.lineIsDirty = true;
	}

	/** The current live line. Public so a test can read it. */
	frame(): string {
		const { columns } = this.options;
		const spinner = SPINNER[this.ticks % SPINNER.length];
		const elapsed = this.options.now() - this.phaseStartedAt;

		if (this.phase === Phases.Download && this.state.downloadTotal > 0) {
			const fraction = this.state.downloaded / this.state.downloadTotal;
			const counts = `${this.state.downloaded}/${this.state.downloadTotal}`;
			const remaining = eta(this.state.downloaded, this.state.downloadTotal, elapsed);
			const suffix = `${counts}  ${formatBytes(this.state.bytes)}${remaining ? `  ETA ${remaining}` : ""}`;
			const prefix = `  ${spinner} ${bar(fraction)} `;
			const room = Math.max(8, columns - prefix.length - suffix.length - 3);
			return `${prefix}${fit(this.state.current, room)}  ${suffix}`;
		}

		if (this.phase === Phases.Resolve) {
			const suffix = `${this.state.resolved} found`;
			const prefix = `  ${spinner} resolving `;
			const room = Math.max(8, columns - prefix.length - suffix.length - 3);
			return `${prefix}${fit(this.state.current, room)}  ${suffix}`;
		}

		// Phases with nothing to count show the clock, and the deadline where there is one, so a
		// wait does not look like a hang.
		const deadline = this.phase === Phases.Preflight ? this.options.preflightTimeoutMs : 0;
		const suffix =
			deadline > 0 ? `${seconds(elapsed)} / ${seconds(deadline)}` : seconds(elapsed);
		const label = this.phase === "" ? undefined : labelByPhase[this.phase];
		const prefix = label === undefined ? `  ${spinner} ` : `  ${spinner} ${label} `;

		if (this.state.current.length === 0) return `${prefix.trimEnd()}  ${suffix}`;

		const room = Math.max(8, columns - prefix.length - suffix.length - 3);
		return `${prefix}${fit(this.state.current, room)}  ${suffix}`;
	}

	private endLine(): void {
		if (this.lineIsDirty) {
			this.options.write(CLEAR_LINE);
			this.lineIsDirty = false;
		}
	}

	private log(line: string): void {
		if (this.options.quiet) return;
		this.endLine();
		this.options.write(`${line}\n`);
	}
}

/** Carriage return and "erase to end of line". */
const CLEAR_LINE = "\r\u001b[2K";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;

const DEFAULT_TICK_INTERVAL = 90;

/** `done` is left out so no spinner animates over the final summary. */
const ANIMATED_PHASES: ReadonlySet<Phase> = new Set([
	Phases.Preflight,
	Phases.Resolve,
	Phases.Measure,
	Phases.Download,
	Phases.Archive,
]);

const announcementByPhase: Partial<Record<Phase, (total: number) => string>> = {
	[Phases.Preflight]: () => "Checking registry…",
	[Phases.Resolve]: (total) => `Resolving ${pluralize(total, "spec")}…`,
	[Phases.Measure]: (total) => `Measuring ${pluralize(total, "platform-specific file")}…`,
	[Phases.Download]: (total) => `Downloading ${pluralize(total, "package")}…`,
	[Phases.Archive]: () => "Packaging…",
};

const labelByPhase: Partial<Record<Phase, string>> = {
	[Phases.Preflight]: "checking the registry",
	[Phases.Measure]: "measuring platform-specific files",
	[Phases.Archive]: "packaging",
};

const basename = (filePath: string): string => {
	const parts = filePath.split(/[/\\]/);
	return parts[parts.length - 1] ?? filePath;
};
