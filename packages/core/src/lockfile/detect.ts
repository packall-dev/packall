/**
 * Working out which lockfile — if any — some content is.
 *
 * Detection is by content, matching how `--file` treats everything else: a
 * lockfile renamed to `deps.txt` still parses, and a `package-lock.json` that
 * is actually a package.json still gets read as one.
 */
import { LockfileFormat } from "../enums/lockfile-format.js";
import { isRecord } from "../utils/is-record.js";
import { tryParseJsonc } from "./json.js";

/** What a blob of file content turned out to be. */
export type LockfileDetection =
	| { readonly _tag: "Supported"; readonly format: LockfileFormat }
	/**
	 * Recognisably a lockfile, but not one we can read. Named explicitly so the
	 * error says "yarn.lock is not supported yet" rather than leaving somebody to
	 * work out why their file parsed as a spec list.
	 */
	| { readonly _tag: "Unsupported"; readonly label: string; readonly hint: string }
	| { readonly _tag: "NotALockfile" };

/**
 * Deliberately cheap and total: it never throws, so `--file` can try this
 * first and fall through to its other shapes when the answer is `NotALockfile`.
 */
export const detectLockfile = (content: string): LockfileDetection => {
	const trimmed = content.trimStart();

	// bun's binary lockfile leads with its own magic string. Worth naming,
	// because `bun install` wrote this by default until 1.2 and the fix is one
	// command.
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

	// pnpm is the only YAML one, and it always declares its version first.
	if (/^lockfileVersion:/m.test(trimmed) || /^(importers|snapshots):/m.test(trimmed)) {
		return { _tag: "Supported", format: LockfileFormat.Pnpm };
	}

	return { _tag: "NotALockfile" };
};

/**
 * Separates the two JSON lockfiles from each other and from a package.json.
 *
 * Both npm and bun write a numeric `lockfileVersion`, so that field alone
 * cannot decide it. bun is the one that carries a `workspaces` map keyed by the
 * empty string; npm keeps the root project under `packages[""]` instead.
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
