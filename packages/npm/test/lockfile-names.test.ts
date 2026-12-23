/**
 * The last test catches a manager added to `LockfileFormat` without a file name, which type-checks
 * and would leave `--lockfile <manager>` finding nothing.
 */
import { describe, expect, it } from "vitest";

import { LockfileFormat } from "../src/enums/lockfile-format.js";
import { formatByLockfileName, lockfileNamesFor } from "../src/lockfile/names.js";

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
	// npm reads `package-lock.json` in preference to `npm-shrinkwrap.json`.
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

	it.each(Object.values(LockfileFormat))("names at least one file for %s", (format) => {
		expect(lockfileNamesFor(format)).not.toEqual([]);
	});
});
