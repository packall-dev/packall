import type { Cursor } from "./cursor.js";
import { take, WHITESPACE_RE } from "./cursor.js";
import { normalizeName } from "./names.js";
import { parseSpecifier, releasesOfSeries, satisfies } from "./versions.js";

/**
 * What a marker is evaluated against, by variable: `python_version`,
 * `sys_platform` and the rest of PEP 508's names. A variable left out is not
 * known, so a comparison that reads it cannot tell.
 */
export type MarkerEnvironment = Readonly<Partial<Record<string, string>>>;

const OPEN_RE = /\(/y;
const CLOSE_RE = /\)/y;
const BOOLEAN_RE = /\b(?:or|and)\b/y;
const IN_RE = /\bin\b/y;
const NOT_RE = /\bnot\b/y;
// Longest first, so `===` is not read as `==`.
const OPERATORS = ["===", "==", "~=", "!=", "<=", ">=", "<", ">"] as const;
const OPERATOR_RE = /===|==|~=|!=|<=|>=|<|>/y;
// A string holds no escape: PEP 508 has none, and reading Python's would make
// one string mean two things.
const STRING_RE = /'[^'\\]*'|"[^"\\]*"/y;
// PEP 508's names, with the dotted spellings it keeps from PEP 345.
const VARIABLE_RE =
	/\b(?:python_version|python_full_version|os[._]name|sys[._]platform|platform_(?:release|system)|platform[._](?:version|machine|python_implementation)|python_implementation|implementation_(?:name|version)|extras?|dependency_groups)\b/y;

type Operator = (typeof OPERATORS)[number] | "in" | "not in";

type Operand =
	| { readonly _tag: "Variable"; readonly name: string }
	| { readonly _tag: "Value"; readonly value: string };

type Comparison = {
	readonly _tag: "Comparison";
	readonly left: Operand;
	readonly operator: Operator;
	readonly right: Operand;
};

/** A marker, read: comparisons joined by `and` in each group, and the groups by `or`. */
export type Marker = {
	readonly _tag: "Marker";
	readonly groups: ReadonlyArray<ReadonlyArray<Comparison | Marker>>;
};

/** The variables compared as versions where the other side reads as one. */
const VERSION_VARIABLES: ReadonlySet<string> = new Set([
	"implementation_version",
	"platform_release",
	"python_full_version",
	"python_version",
]);

const readOperand = (cursor: Cursor): Operand | undefined => {
	const variable = take(cursor, VARIABLE_RE);
	if (variable !== undefined) {
		const name = variable.replace(".", "_");
		return {
			_tag: "Variable",
			name: name === "python_implementation" ? "platform_python_implementation" : name,
		};
	}
	const quoted = take(cursor, STRING_RE);
	return quoted === undefined ? undefined : { _tag: "Value", value: quoted.slice(1, -1) };
};

const readOperator = (cursor: Cursor): Operator | undefined => {
	if (take(cursor, IN_RE) !== undefined) return "in";
	if (take(cursor, NOT_RE) !== undefined) {
		if (take(cursor, WHITESPACE_RE) === undefined) return undefined;
		return take(cursor, IN_RE) === undefined ? undefined : "not in";
	}
	const operator = take(cursor, OPERATOR_RE);
	return OPERATORS.find((known) => known === operator);
};

/** A value compared with `extra` is a name, so it is held in its normalized form, as PEP 685 says. */
const normalizedExtra = (operand: Operand, other: Operand): Operand =>
	operand._tag === "Value" && other._tag === "Variable" && other.name === "extra"
		? { _tag: "Value", value: normalizeName(operand.value) }
		: operand;

const readComparison = (cursor: Cursor): Comparison | undefined => {
	take(cursor, WHITESPACE_RE);
	const left = readOperand(cursor);
	take(cursor, WHITESPACE_RE);
	const operator = left && readOperator(cursor);
	take(cursor, WHITESPACE_RE);
	const right = operator && readOperand(cursor);
	take(cursor, WHITESPACE_RE);
	if (left === undefined || operator === undefined || right === undefined) return undefined;
	return {
		_tag: "Comparison",
		left: normalizedExtra(left, right),
		operator,
		right: normalizedExtra(right, left),
	};
};

const readAtom = (cursor: Cursor): Comparison | Marker | undefined => {
	take(cursor, WHITESPACE_RE);
	if (take(cursor, OPEN_RE) === undefined) return readComparison(cursor);
	take(cursor, WHITESPACE_RE);
	const inner = readMarkerAt(cursor);
	take(cursor, WHITESPACE_RE);
	if (inner === undefined || take(cursor, CLOSE_RE) === undefined) return undefined;
	take(cursor, WHITESPACE_RE);
	return inner;
};

/** Reads a marker from the cursor, leaving it after the marker's last atom. */
export const readMarkerAt = (cursor: Cursor): Marker | undefined => {
	const groups: Array<Array<Comparison | Marker>> = [[]];
	for (;;) {
		const atom = readAtom(cursor);
		if (atom === undefined) return undefined;
		groups.at(-1)?.push(atom);
		const joined = take(cursor, BOOLEAN_RE);
		if (joined === undefined) return { _tag: "Marker", groups };
		if (joined === "or") groups.push([]);
	}
};

/** Reads a PEP 508 environment marker, `python_version < "3.10" and extra == "socks"`, or `undefined`. */
export const parseMarker = (text: string): Marker | undefined => {
	const cursor = { source: text, position: 0 };
	const marker = readMarkerAt(cursor);
	return marker !== undefined && cursor.position === text.length ? marker : undefined;
};

/** `left operator right` read as versions, or `undefined` where `operator right` is not one specifier. */
const comparedAsVersions = (
	left: string,
	operator: Operator,
	right: string,
): boolean | undefined => {
	if (right.includes(",")) return undefined;
	const specifier = parseSpecifier(`${operator}${right}`);
	return specifier?.length === 1 ? satisfies(left, specifier) : undefined;
};

const equal = (left: string, right: string) => left === right;
const never = () => false;
const meaningless = () => undefined;

/** Each operator on two texts. `<` and `>` hold for no text, and `~=` and `===` mean nothing on it. */
const textComparisonByOperator = {
	in: (left, right) => right.includes(left),
	"not in": (left, right) => !right.includes(left),
	"==": equal,
	"<=": equal,
	">=": equal,
	"!=": (left, right) => left !== right,
	"<": never,
	">": never,
	"~=": meaningless,
	"===": meaningless,
} as const satisfies Record<Operator, (left: string, right: string) => boolean | undefined>;

/**
 * A comparison of a full version, `variable`, where the environment knows
 * only `python_version`: the answer every release of that series gives, or
 * `undefined` when they differ.
 */
const compareInSeries = (
	comparison: Comparison,
	environment: MarkerEnvironment,
	variable: string,
	series: string,
): boolean | undefined => {
	// `in` and `not in` look for text inside text, which no handful of releases
	// can stand for, so the environment decides them.
	if (comparison.operator === "in" || comparison.operator === "not in") return undefined;
	const named = [comparison.left, comparison.right].flatMap((operand) =>
		operand._tag === "Value" ? operand.value : [],
	);
	const answers = new Set(
		releasesOfSeries(series, named).map((release) =>
			compare(comparison, { ...environment, [variable]: release }),
		),
	);
	return answers.size === 1 ? [...answers][0] : undefined;
};

/**
 * The series a full version `variable` is known to by `environment`, when
 * that is all it knows of it: `python_full_version`, and
 * `implementation_version` under CPython, whose version it is.
 */
const seriesOf = (variable: string, environment: MarkerEnvironment): string | undefined => {
	const fullVersion =
		variable === "python_full_version" ||
		(variable === "implementation_version" && environment["implementation_name"] === "cpython");
	return fullVersion && environment[variable] === undefined
		? environment["python_version"]
		: undefined;
};

/**
 * One comparison, or `undefined` when it cannot tell: the variable is not in
 * `environment`, or the comparison has no meaning, as between two strings or
 * two variables. A full version `environment` knows only by its series is
 * answered when every release of that series answers it alike.
 */
const compare = (comparison: Comparison, environment: MarkerEnvironment): boolean | undefined => {
	const { left, operator, right } = comparison;
	const [variable, ...others] = [left, right].flatMap((operand) =>
		operand._tag === "Variable" ? operand.name : [],
	);
	if (variable === undefined || others.length > 0) return undefined;
	const series = seriesOf(variable, environment);
	if (series !== undefined) return compareInSeries(comparison, environment, variable, series);
	const valueOf = (operand: Operand) =>
		operand._tag === "Value" ? operand.value : environment[operand.name];
	const leftValue = valueOf(left);
	const rightValue = valueOf(right);
	if (leftValue === undefined || rightValue === undefined) return undefined;
	const asVersions = VERSION_VARIABLES.has(variable)
		? comparedAsVersions(leftValue, operator, rightValue)
		: undefined;
	return asVersions ?? textComparisonByOperator[operator](leftValue, rightValue);
};

/** Kleene's `and`: false when any is, true when all are, and otherwise `undefined`. */
const all = (answers: ReadonlyArray<boolean | undefined>): boolean | undefined =>
	answers.includes(false) ? false : answers.includes(undefined) ? undefined : true;

/** Kleene's `or`: true when any is, false when all are, and otherwise `undefined`. */
const any = (answers: ReadonlyArray<boolean | undefined>): boolean | undefined =>
	answers.includes(true) ? true : answers.includes(undefined) ? undefined : false;

const evaluateIn = (marker: Marker, environment: MarkerEnvironment): boolean | undefined =>
	any(
		marker.groups.map((group) =>
			all(
				group.map((atom) =>
					atom._tag === "Marker"
						? evaluateIn(atom, environment)
						: compare(atom, environment),
				),
			),
		),
	);

/**
 * Whether a marker holds in `environment` for a package asked for with
 * `extras`: `true`, `false`, or `undefined` when the variables `environment`
 * leaves out decide it.
 *
 * `extra` is each of `extras` in turn, and the empty string, and the marker
 * holds when it holds for any of them, as a dependency asked for with extras
 * also has the dependencies asked for without. A comparison reads its two
 * sides as versions where the variable is a version and the other side, with
 * the operator, is a PEP 440 specifier, and as text otherwise.
 */
export const evaluateMarker = (
	marker: Marker,
	environment: MarkerEnvironment,
	extras: ReadonlyArray<string>,
): boolean | undefined =>
	any(
		["", ...extras].map((extra) =>
			evaluateIn(marker, { ...environment, extra: normalizeName(extra) }),
		),
	);
