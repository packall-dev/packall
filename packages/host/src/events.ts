import * as Data from "effect/Data";

import type { Phase, ProgressEvent, ResolutionWarning } from "@packall/core";
import type { Inspection } from "./inspection.js";
import { secretValues } from "./secrets.js";

const url = /(?:https?:|ftp:|[/\\]{2}\S)/i;
const controls = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu;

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
	const secrets = secretValues();
	const warned = new Set<string>();
	function redact(value: string) {
		const clean = value.replaceAll(controls, "");
		if (url.test(clean)) return "<redacted>";
		if (secrets.contains(value) || secrets.contains(clean)) return "<redacted>";
		return clean;
	}
	function markdown(text: string) {
		// A soft line break can split any part of a URL. A blank line
		// starts a new Markdown block and ends the possible continuation.
		let wrapped = false;
		return text
			.replaceAll(/\r\n?/g, "\n")
			.split("\n")
			.map((line) => {
				const clean = line.replaceAll(controls, "");
				if (!clean.trim()) wrapped = false;
				else if (url.test(clean)) wrapped = true;
				if (wrapped || secrets.contains(line) || secrets.contains(clean))
					return "<redacted>";
				return line.replaceAll(controls, (c) => (c === "\t" ? c : ""));
			})
			.join("\n");
	}
	function notify(event: Extract<BundleEvent, { kind: "progress" | "warning" }>) {
		const safe = { ...event, message: redact(event.message) };
		if (safe.kind === "warning") warnings.push(safe);
		onEvent?.(safe);
	}
	function policy(diagnostics: readonly Diagnostic[]) {
		for (const diagnostic of diagnostics) {
			const key = JSON.stringify(diagnostic);
			if (diagnostic.severity === "error" || warned.has(key)) continue;
			warned.add(key);
			notify({ kind: "warning", message: diagnostic.code, diagnostic });
		}
	}
	function progress(event: ProgressEvent) {
		if (event._tag === "Warning") notify({ kind: "warning", message: event.message });
		else if ("phase" in event)
			notify({ kind: "progress", phase: event.phase, message: event._tag });
		else
			notify({
				kind: "progress",
				registration: "ecosystem" in event ? event.ecosystem : undefined,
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
		const policyWarnings = warnings.filter((warning) => warning.diagnostic !== undefined);
		warnings.length = 0;
		warnings.push(...policyWarnings);
	}
	return {
		warnings,
		secrets,
		notify,
		policy,
		progress,
		redact,
		markdown,
		resolution,
		files,
		beginNextPass,
	};
}
