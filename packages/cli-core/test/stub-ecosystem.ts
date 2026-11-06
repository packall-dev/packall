/**
 * An ecosystem that reads specs and nothing else, for the helpers that only
 * route and compare them. It takes `name` and `name@version`; every other rule
 * throws, so a test that reaches one fails rather than passing on a made-up
 * answer.
 */
import * as Result from "effect/Result";

import type { LockfileName, PackageSpec, Selector } from "@packall/core";
import { Ecosystem, formatSelector, makeEcosystems } from "@packall/core";

const unused = (): never => {
	throw new Error("the stub ecosystem only reads specs");
};

export class StubEcosystem extends Ecosystem {
	readonly lockfiles: ReadonlyArray<LockfileName> = [];

	constructor(readonly id: string) {
		super();
	}

	parseSpec(text: string): Result.Result<PackageSpec> {
		const at = text.lastIndexOf("@");
		return at > 0
			? Result.succeed({
					name: text.slice(0, at),
					selector: { _tag: "Exact", version: text.slice(at + 1) },
					raw: text,
				})
			: Result.succeed({ name: text, selector: { _tag: "Tag", tag: "latest" }, raw: text });
	}

	formatPackage(name: string, version: string): string {
		return `${name}@${version}`;
	}

	formatSpec(name: string, selector: Selector): string {
		return `${name}@${formatSelector(selector)}`;
	}

	readInputFile(): never {
		return unused();
	}

	selectVersions(): never {
		return unused();
	}

	compareVersions(): never {
		return unused();
	}

	metadataFiles(): never {
		return unused();
	}

	followsEdge(): never {
		return unused();
	}

	edgeTarget(): never {
		return unused();
	}

	includes(): never {
		return unused();
	}

	platformsOf(): never {
		return unused();
	}

	manifestOptions(): never {
		return unused();
	}

	treePath(): never {
		return unused();
	}

	flatFileName(): never {
		return unused();
	}

	fileSafeName(): never {
		return unused();
	}

	importGuide(): never {
		return unused();
	}

	manifestEntry(): never {
		return unused();
	}
}

/** A run whose default ecosystem is a stub with the id `npm`. */
export const stubRun = makeEcosystems(new StubEcosystem("npm"));

/** A run like `stubRun` whose specs may also name a second stub, `pypi`. */
export const stubMixedRun = makeEcosystems(new StubEcosystem("npm"), [new StubEcosystem("pypi")]);
