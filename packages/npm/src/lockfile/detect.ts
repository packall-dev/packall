import { isRecord } from "@packall/core";
import { LockfileFormat } from "../enums/lockfile-format.js";
import { tryParseJsonc } from "./json.js";

export type LockfileDetection =
	| { readonly _tag: "Supported"; readonly format: LockfileFormat }
	/** A lockfile packall cannot read, named so the error can say which it is. */
	| { readonly _tag: "Unsupported"; readonly label: string; readonly hint: string }
	| { readonly _tag: "NotALockfile" };

/**
 * Never throws, so `--file` can try this first and fall through to its other shapes when the answer
 * is `NotALockfile`.
 */
export const detectLockfile = (content: string): LockfileDetection => {
	const trimmed = content.trimStart();

	// bun's binary lockfile starts with its own magic string. `bun install` wrote this format by
	// default before 1.2.
	if (trimmed.startsWith("bun-lockfile-format-v0")) {
		return {
			_tag: "Unsupported",
			label: "a binary bun lockfile (bun.lockb)",
			hint: "Run `bun install --save-text-lockfile` to produce a bun.lock, and pass that instead.",
		};
	}

	if (/^__metadata:/m.test(trimmed) || /^# yarn lockfile v\d/m.test(trimmed)) {
		return {
			_tag: "Unsupported",
			label: "a yarn lockfile",
			hint: "yarn is not supported yet. Point --file at the package.json instead, or pass --lockfile off.",
		};
	}

	if (trimmed.startsWith("{")) return detectJsonLockfile(trimmed);

	if (/^lockfileVersion:/m.test(trimmed) || /^(importers|snapshots):/m.test(trimmed)) {
		return { _tag: "Supported", format: LockfileFormat.Pnpm };
	}

	return { _tag: "NotALockfile" };
};

/**
 * Separates the two JSON lockfiles from each other and from a package.json. Both npm and bun write
 * a numeric `lockfileVersion`. bun carries a `workspaces` map keyed by the empty string, and npm
 * keeps the root project under `packages[""]`.
 */
const detectJsonLockfile = (trimmed: string): LockfileDetection => {
	const parsed = tryParseJsonc(trimmed);
	if (!isRecord(parsed)) return { _tag: "NotALockfile" };

	const workspaces = parsed["workspaces"];
	if (isRecord(workspaces) && Object.hasOwn(workspaces, "")) {
		return { _tag: "Supported", format: LockfileFormat.Bun };
	}

	if (typeof parsed["lockfileVersion"] === "number") {
		return { _tag: "Supported", format: LockfileFormat.Npm };
	}

	return { _tag: "NotALockfile" };
};
