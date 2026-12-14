import * as fc from "fast-check";

import playground from "./playground.json" with { type: "json" };

export type Scenario = {
	plugins: readonly ("npm" | "pypi" | "uv")[];
	overrides: readonly ("pypi" | "uv")[];
	ecosystem: string;
	specs: readonly (string | { spec: string; skipped: true })[];
	preview: boolean;
	steps: readonly { policy: "warn" | "deny"; approve: readonly string[] }[];
};

const spec = fc.constantFrom(
	"requests",
	"demo==1",
	"npm:demo",
	"pypi:demo==1",
	"pypi:requests",
	"uv:requests",
	"uv:demo==1",
	"py:requests",
	"py:npm:x",
	"js:@a/b@1",
	"workspace:*",
	"https://example.invalid/x",
);
const registration = fc.tuple(fc.constant("npm"), fc.constant("pypi"));
const arbitrary: fc.Arbitrary<Scenario> = fc.record({
	plugins: fc.oneof(
		registration,
		fc.tuple(fc.constant("npm"), fc.constant("pypi"), fc.constant("uv")),
		fc.tuple(fc.constant("npm"), fc.constant("pypi"), fc.constant("pypi")),
	),
	overrides: fc.array(fc.constantFrom("pypi", "uv"), { maxLength: 2 }),
	ecosystem: fc.constantFrom("npm", "pypi", "py", "js"),
	specs: fc.array(fc.oneof(spec, fc.record({ spec, skipped: fc.constant(true) })), {
		minLength: 1,
		maxLength: 6,
	}),
	preview: fc.boolean(),
	steps: fc.array(
		fc.record({
			policy: fc.constantFrom("warn", "deny"),
			approve: fc.array(
				fc.constantFrom(
					"pypi",
					"py",
					"pypi:plan",
					"pypi:native",
					"py:*",
					"pypi:*",
					"uv:native",
					"uv:*",
					"host:*",
					"*",
				),
				{ maxLength: 3 },
			),
		}),
		{ minLength: 1, maxLength: 5 },
	),
});

if (playground.version !== 1) throw new Error("Unsupported playground format");
const fixed = Object.entries(playground.scenarios).map(([name, history]) => {
	if (!arbitrary.canShrinkWithoutContext(history))
		throw new Error(`Invalid playground scenario: ${name}`);
	return { name, history };
});

export const histories = { arbitrary, fixed, runs: 64, fixedSeeds: [223] };
