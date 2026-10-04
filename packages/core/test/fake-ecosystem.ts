/**
 * In-memory ecosystems for tests.
 *
 * Core parses specs and reads input files only through the ecosystems it is
 * given, so its tests bring their own: a `name@selector` grammar close enough
 * to npm's for the engine tests, with none of npm's name rules, and an input
 * file that is a list of those specs.
 */
import * as Result from "effect/Result";
import semver from "semver";

import type { InputFileOptions, InputFileResult } from "../src/ecosystem/ecosystem.js";
import { Ecosystem } from "../src/ecosystem/ecosystem.js";
import type { Ecosystems } from "../src/ecosystem/ecosystems.js";
import { makeEcosystems, parseSpec as parseRouted } from "../src/ecosystem/ecosystems.js";
import { InputFileKind } from "../src/enums/input-file-kind.js";
import { InvalidSpecError, UnrecognizedInputFileError } from "../src/errors.js";
import type { PackageSpec, Selector } from "../src/spec.js";

const selectorOf = (text: string): Selector => {
	if (text.length === 0) return { _tag: "Tag", tag: "latest" };
	if (semver.valid(text) !== null) return { _tag: "Exact", version: text };
	if (semver.validRange(text) !== null) return { _tag: "Range", range: text };
	return { _tag: "Tag", tag: text };
};

/** One call to `FakeEcosystem.readInputFile`. */
type FileRead = {
	readonly filePath: string;
	readonly content: string;
	readonly options: InputFileOptions;
};

/** An ecosystem with this id and a `name@selector` grammar, which records what it was handed. */
export class FakeEcosystem extends Ecosystem {
	readonly seen: Array<string> = [];
	readonly files: Array<FileRead> = [];
	readonly lockfiles = [{ name: "fake.lock", format: "fake" }];

	constructor(readonly id: string) {
		super();
	}

	parseSpec(text: string): Result.Result<PackageSpec, InvalidSpecError> {
		this.seen.push(text);
		const input = text.trim();
		if (input.length === 0) return Result.fail(new InvalidSpecError(text, "spec is empty"));

		const at = input.lastIndexOf("@");
		const name = at > 0 ? input.slice(0, at) : input;
		if (/[:\s]/.test(name)) {
			return Result.fail(new InvalidSpecError(text, "name is not a package name"));
		}

		return Result.succeed({
			name,
			selector: selectorOf(at > 0 ? input.slice(at + 1) : ""),
			raw: text,
		});
	}

	formatPackage(name: string, version: string): string {
		return `${name}@${version}`;
	}

	/** Reads a manifest with one spec on each line, and refuses any other content. */
	readInputFile(
		filePath: string,
		content: string,
		options: InputFileOptions,
	): Result.Result<InputFileResult, UnrecognizedInputFileError> {
		this.files.push({ filePath, content, options });

		const specs: Array<PackageSpec> = [];
		for (const line of content.split("\n")) {
			const parsed = this.parseSpec(line);
			if (Result.isFailure(parsed))
				return Result.fail(new UnrecognizedInputFileError(filePath));
			specs.push(parsed.success);
		}

		return Result.succeed({ kind: InputFileKind.PackageJson, specs, warnings: [] });
	}
}

/** A run whose only ecosystem is a fake one. */
export const fakeEcosystems: Ecosystems = makeEcosystems(new FakeEcosystem("fake"));

/** Parses a spec for the engine tests, which only ever give valid ones. */
export const parseSpec = (raw: string): PackageSpec =>
	Result.getOrThrow(parseRouted(raw, fakeEcosystems));
