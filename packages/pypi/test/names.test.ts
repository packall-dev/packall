import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { isProjectName, normalizeName } from "../src/names.js";

const Word = Schema.Literals(["requests", "Foo", "BAR", "x", "Z9", "0", "py3"]);
const Separator = Schema.Literals(["-", "_", "."]);

/** A valid project name, as its words and the run of separators after each but the last. */
const Name = Schema.Struct({
	first: Word,
	rest: Schema.Array(
		Schema.Tuple([
			Schema.Array(Separator).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
			Word,
		]),
	).check(Schema.isMaxLength(3)),
});

const written = ({ first, rest }: typeof Name.Type): string =>
	first + rest.map(([separators, word]) => separators.join("") + word).join("");

describe("normalizeName", () => {
	it.prop(
		"lowercases a valid name and joins its words with one hyphen",
		{ name: Name },
		({ name }) => {
			const text = written(name);
			const words = [name.first, ...name.rest.map(([, word]) => word)];

			expect(isProjectName(text)).toBe(true);
			expect(normalizeName(text)).toBe(words.join("-").toLowerCase());
		},
	);

	it.prop(
		"leaves a valid name valid, and changes nothing a second time",
		{ name: Name },
		({ name }) => {
			const normal = normalizeName(written(name));

			expect(isProjectName(normal)).toBe(true);
			expect(normalizeName(normal)).toBe(normal);
		},
	);
});
