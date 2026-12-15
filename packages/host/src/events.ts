import * as Data from "effect/Data";

import type { Phase, ProgressEvent, ResolutionWarning } from "@packall/core";
import type { Inspection } from "./inspection.js";
import { secretValues } from "./secrets.js";

const scheme = /(?:https?|ftp):/i;

// Spaces and soft breaks can split either slash from the authority. A pair
// of slashes alone is also common in comments and shell commands.
function networkPath(text: string) {
	const start = text.search(/[/\\]\s*[/\\]/);
	if (start < 0) return -1;
	const path = text.slice(start).replaceAll(/\s/g, "");
	return /[@?#]|:_(?:authToken|auth|password)=/i.test(path) ? start : -1;
}

const controls = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu;

export function safeMetadata(value: string, context: "value" | "help" = "value") {
	return (
		value === value.replaceAll(controls, "") &&
		(context === "help" || networkPath(value) < 0) &&
		!/(?:\b[a-z][a-z\d+.-]*:|[/\\]\s*[/\\]\s*)\S*[@?#]/i.test(value) &&
		!/:_(?:authToken|auth|password)\s*=/i.test(value)
	);
}

export function redactDiagnostic(value: string, context: "message" | "key" = "message") {
	const clean = value.replaceAll(controls, "");
	if (scheme.test(clean) || networkPath(clean) >= 0) return "<redacted>";
	// Structured keys stay distinct. The formatter escapes their control characters.
	return context === "key" ? value : clean;
}

type Diagnostic = Inspection["diagnostics"][number];

/**
 * Errors identify a phase, registration or input position. The original plugin
 * error can contain credentials and is never attached.
 * @since next
 */
export class BundleError extends Data.TaggedError("BundleError")<{
	readonly code:
		| "input"
		| "policy"
		| "settings"
		| "planning_unsupported"
		| "registry"
		| "manager"
		| "inventory"
		| "resolution"
		| "output";
	readonly registration?: string;
	readonly diagnostics?: readonly Diagnostic[];
}> {}

/** Payload paths are relative to their output. A dry run has no artifacts.
 * @since next
 */
export type BundleReport = {
	readonly dryRun: boolean;
	readonly approved: readonly string[];
	readonly skipped: readonly number[];
	readonly files: ReadonlyArray<{
		readonly registration: string;
		readonly path: string;
		readonly archive?: string;
	}>;
	readonly artifacts: readonly string[];
	readonly warnings: readonly Extract<BundleEvent, { kind: "warning" }>[];
};

/** Exactly one terminal event follows a run's progress and warnings.
 * @since next
 */
export type BundleEvent =
	| {
			readonly kind: "progress";
			readonly registration?: string;
			readonly message: string;
			readonly phase?: Phase;
	  }
	| {
			readonly kind: "warning";
			readonly registration?: string;
			readonly message: string;
			readonly diagnostic?: Diagnostic;
	  }
	| { readonly kind: "result"; readonly report: BundleReport }
	| { readonly kind: "error"; readonly error: BundleError }
	| { readonly kind: "cancelled" };

export function reporter(onEvent?: (event: BundleEvent) => void) {
	const warnings: Extract<BundleEvent, { kind: "warning" }>[] = [];
	const runWarnings: Extract<BundleEvent, { kind: "warning" }>[] = [];
	const secrets = secretValues();
	const warned = new Set<string>();
	function redact(value: string) {
		const clean = redactDiagnostic(value);
		if (secrets.contains(value) || secrets.contains(clean)) return "<redacted>";
		return clean;
	}
	function markdownBlock(block: string) {
		const lines = block.split("\n");
		const clean = lines.map((line) => line.replaceAll(controls, ""));
		const text = clean.join("\n");
		const start = networkPath(text);
		const first = start < 0 ? Infinity : text.slice(0, start).split("\n").length - 1;
		let wrapped = false;
		return lines
			.map((line, i) => {
				const safe = clean[i] ?? "";
				wrapped ||= i >= first || scheme.test(safe);
				if (wrapped || secrets.contains(line) || secrets.contains(safe))
					return "<redacted>";
				return line.replaceAll(controls, (c) => (c === "\t" ? c : ""));
			})
			.join("\n");
	}
	function markdown(text: string) {
		// A URL can continue through soft breaks until the next blank line.
		return text
			.replaceAll(/\r\n?/g, "\n")
			.split(/(\n[^\S\n]*\n)/)
			.map(markdownBlock)
			.join("");
	}
	function notify(
		event: Extract<BundleEvent, { kind: "progress" | "warning" }>,
		lifetime: "pass" | "run" | "selection" = "pass",
	) {
		const safe = { ...event, message: redact(event.message) };
		if (safe.kind === "warning") {
			warnings.push(safe);
			if (lifetime === "run") runWarnings.push(safe);
			if (lifetime === "selection") {
				// Each pass reports its own selection, but listeners hear a warning once.
				const key = JSON.stringify([event.registration, event.message]);
				if (warned.has(key)) return;
				warned.add(key);
			}
		}
		onEvent?.(safe);
	}
	function policy(diagnostics: readonly Diagnostic[]) {
		for (const diagnostic of diagnostics) {
			const key = JSON.stringify(diagnostic);
			if (diagnostic.severity === "error" || warned.has(key)) continue;
			warned.add(key);
			notify({ kind: "warning", message: diagnostic.code, diagnostic }, "run");
		}
	}
	function selection(registration: string, messages: readonly string[]) {
		for (const message of new Set(messages))
			notify({ kind: "warning", registration, message }, "selection");
	}
	function packageProgress(event: Extract<ProgressEvent, { ecosystem: string }>): ProgressEvent {
		const fields = {
			ecosystem: redact(event.ecosystem),
			name: redact(event.name),
			version: redact(event.version),
			label: redact(event.label),
		};
		const { _tag } = event;
		switch (_tag) {
			case "PackageResolved":
				return {
					_tag,
					...fields,
					resolvedCount: event.resolvedCount,
					pendingCount: event.pendingCount,
				};
			case "DownloadStarted":
				return { _tag, ...fields };
			case "DownloadCompleted":
				return {
					_tag,
					...fields,
					bytes: event.bytes,
					completedCount: event.completedCount,
					totalCount: event.totalCount,
				};
			case "DownloadRetrying":
				return { _tag, ...fields, attempt: event.attempt, reason: redact(event.reason) };
		}
	}
	function safeProgress(event: ProgressEvent): ProgressEvent {
		const { _tag } = event;
		switch (_tag) {
			case "Warning":
				return { _tag, message: redact(event.message) };
			case "PhaseStarted":
				return {
					_tag,
					phase: event.phase,
					...(event.total === undefined ? {} : { total: event.total }),
				};
			case "PhaseCompleted":
				return { _tag, phase: event.phase };
			case "ArchiveStarted":
				return { _tag, path: redact(event.path), entryCount: event.entryCount };
			case "ArchiveCompleted":
				return { _tag, path: redact(event.path), bytes: event.bytes };
			default:
				return packageProgress(event);
		}
	}
	function progress(event: ProgressEvent, registry?: string) {
		if (event._tag === "Warning") {
			// Cached registries do not repeat their startup warnings on a replan.
			notify(
				{ kind: "warning", registration: registry, message: event.message },
				registry === undefined ? "pass" : "run",
			);
			return;
		}
		notify({
			kind: "progress",
			registration: registry ?? ("ecosystem" in event ? event.ecosystem : undefined),
			...("phase" in event ? { phase: event.phase } : {}),
			message: event._tag,
		});
	}
	function resolution(messages: readonly ResolutionWarning[] = []) {
		for (const { message } of messages) notify({ kind: "warning", message });
	}
	function files(projected: BundleReport["files"], writeReport: boolean) {
		const safe = [];
		for (const file of projected) {
			const path = redact(file.path);
			const archive = file.archive && redact(file.archive);
			// A file report must name the real destination. Never write a secret
			// to disk or substitute a path that won't work offline.
			if (writeReport && (path !== file.path || archive !== file.archive)) return;
			safe.push({ registration: file.registration, path, archive });
		}
		return safe;
	}
	function beginNextPass() {
		warnings.length = 0;
		warnings.push(...runWarnings);
	}
	return {
		warnings,
		secrets,
		notify,
		policy,
		selection,
		progress,
		safeProgress,
		redact,
		markdown,
		resolution,
		files,
		beginNextPass,
	};
}
