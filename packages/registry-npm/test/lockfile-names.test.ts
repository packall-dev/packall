/**
 * The lockfile name ↔ manager mapping.
 *
 * Small enough to look self-evidently correct, and public — both halves are in
 * `@packall/registry-npm`'s barrel and therefore in the generated API reference. The
 * test that earns its keep is the last one: adding a manager to
 * `LockfileFormat` without adding its file name to the map is a change that
 * type-checks, and would leave `--lockfile <new-manager>` silently finding
 * nothing to detect.
 */
import { describe, expect, it } from "vitest";

import { LockfileFormat } from "../src/enums/lockfile-format.js";
import { formatByLockfileName, lockfileNamesFor } from "../src/lockfile/names.js";

/** Declared rather than inferred, so indexing the map below needs no cast. */
const readings: ReadonlyArray<[keyof typeof formatByLockfileName, LockfileFormat]> = [
	["package-lock.json", LockfileFormat.Npm],
	["npm-shrinkwrap.json", LockfileFormat.Npm],
	["pnpm-lock.yaml", LockfileFormat.Pnpm],
	["bun.lock", LockfileFormat.Bun],
];

describe("formatByLockfileName", () => {
	it.each(readings)("reads %s as %s", (name, format) => {
		expect(formatByLockfileName[name]).toBe(format);
	});
});

describe("lockfileNamesFor", () => {
	// npm reads `package-lock.json` in preference to `npm-shrinkwrap.json`, and a
	// directory holding both has to be searched the same way or the bundle pins
	// versions from the file npm itself would have ignored.
	it("keeps npm's own search order", () => {
		expect(lockfileNamesFor(LockfileFormat.Npm)).toEqual([
			"package-lock.json",
			"npm-shrinkwrap.json",
		]);
	});

	it.each([
		[LockfileFormat.Pnpm, ["pnpm-lock.yaml"]],
		[LockfileFormat.Bun, ["bun.lock"]],
	])("names the one file %s writes", (format, expected) => {
		expect(lockfileNamesFor(format)).toEqual(expected);
	});

	it.each(Object.entries(formatByLockfileName))("round-trips %s", (name, format) => {
		expect(lockfileNamesFor(format)).toContain(name);
	});

	// The guard: a new `LockfileFormat` member with no entry in the map.
	it.each(Object.values(LockfileFormat))("names at least one file for %s", (format) => {
		expect(lockfileNamesFor(format)).not.toEqual([]);
	});
});
