import type { Pep440Version } from "@renovatebot/pep440";
import * as Pep440 from "@renovatebot/pep440";

type Clause =
	/** `===`: the candidate's text, whether or not it is a PEP 440 version. */
	| { readonly _tag: "Identity"; readonly text: string }
	/** `==1.2.*` or `!=1.2.*`: every version whose release starts with the prefix. */
	| { readonly _tag: "Prefix"; readonly negated: boolean; readonly prefix: Pep440Version }
	| {
			readonly _tag: "Compared";
			readonly operator: "==" | "!=" | "~=" | "<=" | ">=" | "<" | ">";
			readonly version: Pep440Version;
	  };

/** A specifier set, read. Empty for one that admits any version. */
export type Specifier = ReadonlyArray<Clause>;

const LOCAL_RE = /^[a-z0-9]+(?:[-_.][a-z0-9]+)*$/i;

const IDENTITY_TEXT_RE = /^[a-z0-9.!+_*-]+$/i;

const ORDERED_OPERATORS = ["~=", "<=", ">=", "<", ">"] as const;

const CLAUSE_RE = /^(===|~=|==|!=|<=|>=|<|>)\s*(\S+)$/;

/** What a `.*` may follow: an epoch and a release, and nothing else. */
const RELEASE_ONLY_RE = /^v?(?:\d+!)?\d+(?:\.\d+)*$/i;

// Release segments of what PEP 440 cannot read compare as numbers, so `2.10x` follows `2.9x`.
const collator = new Intl.Collator("en", { numeric: true });

const isDigits = (segment: string): boolean => /^\d+$/.test(segment);

const withoutLeadingZeros = (digits: string): string => digits.replace(/^0+(?=\d)/, "");

// The library holds a version's numbers as doubles, so past 15 digits two
// different numbers can read as one, and a version would print altered.
const hasOversizedNumber = (publicVersion: string): boolean =>
	(publicVersion.match(/\d+/g) ?? []).some((run) => withoutLeadingZeros(run).length > 15);

/** A local version's segments joined by dots, lower-case, with numbers in their shortest form. */
const normalLocal = (local: string): string =>
	local
		.split(/[-_.]/)
		.map((segment) =>
			isDigits(segment) ? withoutLeadingZeros(segment) : segment.toLowerCase(),
		)
		.join(".");

// The local version is read here and left out of what the library sees: it reads
// a segment with `Number`, so `0x10` would be `16`, and `1e21` would print as
// `1e+21`, which it then throws on when asked to compare.
const read = (version: string): Pep440Version | undefined => {
	const plus = version.indexOf("+");
	const publicVersion = plus === -1 ? version : version.slice(0, plus);
	const local = plus === -1 ? undefined : version.slice(plus + 1);
	if (local !== undefined && !LOCAL_RE.test(local)) return undefined;
	if (hasOversizedNumber(publicVersion)) return undefined;
	const parsed = Pep440.explain(publicVersion);
	if (parsed === null) return undefined;
	return local === undefined ? parsed : { ...parsed, local: normalLocal(local) };
};

/** Two local segments by PEP 440: numbers by value, after every other segment, which sort as text. */
const compareSegments = (a: string, b: string): number => {
	if (isDigits(a) !== isDigits(b)) return isDigits(a) ? 1 : -1;
	// Digits have no leading zeros here, so the longer is the larger.
	const byLength = isDigits(a) ? a.length - b.length : 0;
	return byLength || Number(a > b) - Number(a < b);
};

const compareLocals = (a: string | null, b: string | null): number => {
	const left = a === null ? [] : a.split(".");
	const right = b === null ? [] : b.split(".");
	for (const [index, segment] of left.entries()) {
		const other = right[index];
		if (other === undefined) return 1;
		const order = compareSegments(segment, other);
		if (order !== 0) return order;
	}
	return left.length - right.length;
};

const compareRead = (a: Pep440Version, b: Pep440Version): number =>
	Pep440.compare(a.public, b.public) || compareLocals(a.local, b.local);

// `Pep440.clean` writes a local version's segments with commas between them, so
// this builds the text from what `explain` reports.
const canonical = (version: Pep440Version): string =>
	version.local === null ? version.public : `${version.public}+${version.local}`;

const withoutTrailingZeros = (release: ReadonlyArray<number>): ReadonlyArray<number> => {
	const last = release.findLastIndex((segment) => segment !== 0);
	return release.slice(0, last + 1);
};

/** Whether `version` is one PEP 440 can read and this module can order. */
export const isVersion = (version: string): boolean => read(version) !== undefined;

/** Whether `version` is a dev release or a prerelease. Text PEP 440 cannot read is neither. */
export const isPrerelease = (version: string): boolean => read(version)?.is_prerelease === true;

/** `version` in PEP 440's normal form, `1.0-RC.1` as `1.0rc1`. Text PEP 440 cannot read stays as it is. */
export const normalizeVersion = (version: string): string => {
	const parsed = read(version);
	return parsed === undefined ? version : canonical(parsed);
};

/**
 * A key two spellings of one version share, so `1.0`, `1.0.0` and `v1.0` have
 * one. Text PEP 440 cannot read has a key of its own, which no version shares.
 */
export const versionIdentity = (version: string): string => {
	const parsed = read(version);
	if (parsed === undefined) return `unread:${version}`;
	const { epoch, release, pre, post, dev, local } = parsed;
	return JSON.stringify([epoch, withoutTrailingZeros(release), pre, post, dev, local]);
};

/**
 * Orders two versions by PEP 440: negative when `a` is the older. Text PEP 440
 * cannot read sorts before every version, its own numbers compared as numbers.
 */
export const compareVersions = (a: string, b: string): number => {
	const left = read(a);
	const right = read(b);
	if (left === undefined || right === undefined) {
		return Number(left !== undefined) - Number(right !== undefined) || collator.compare(a, b);
	}
	return compareRead(left, right);
};

const readPrefix = (operator: "==" | "!=", base: string): Clause | undefined => {
	const prefix = RELEASE_ONLY_RE.test(base) ? read(base) : undefined;
	return prefix && { _tag: "Prefix", negated: operator === "!=", prefix };
};

const readEquality = (operator: "==" | "!=", version: string): Clause | undefined => {
	if (version.endsWith(".*")) return readPrefix(operator, version.slice(0, -2));
	const named = read(version);
	return named && { _tag: "Compared", operator, version: named };
};

const readOrdered = (operator: string, version: string): Clause | undefined => {
	const ordered = ORDERED_OPERATORS.find((known) => known === operator);
	const parsed = read(version);
	// Only `==` and `!=` name a local version, and `~=` needs a segment to drop.
	if (ordered === undefined || parsed === undefined || parsed.local !== null) return undefined;
	if (ordered === "~=" && parsed.release.length < 2) return undefined;
	return { _tag: "Compared", operator: ordered, version: parsed };
};

const readClause = (text: string): Clause | undefined => {
	const [, operator, version = ""] = CLAUSE_RE.exec(text) ?? [];
	if (operator === undefined) return undefined;
	// A root's specifier is echoed into a command to paste, so `===` holds no shell syntax.
	if (operator === "===") {
		return IDENTITY_TEXT_RE.test(version) ? { _tag: "Identity", text: version } : undefined;
	}
	return operator === "==" || operator === "!="
		? readEquality(operator, version)
		: readOrdered(operator, version);
};

/**
 * Reads a PEP 440 specifier set, or `undefined` when a clause is not one. An
 * empty clause is dropped, as PEP 508's trailing comma leaves one.
 */
export const parseSpecifier = (text: string): Specifier | undefined => {
	const clauses: Array<Clause> = [];
	for (const part of text.split(",")) {
		if (part.trim() === "") continue;
		const clause = readClause(part.trim());
		if (clause === undefined) return undefined;
		clauses.push(clause);
	}
	return clauses;
};

/** A release that starts with `release` once the shorter is padded with zeros, in `epoch`. */
const startsWith = (
	candidate: Pep440Version,
	epoch: number,
	release: ReadonlyArray<number>,
): boolean =>
	candidate.epoch === epoch &&
	release.every((segment, index) => (candidate.release[index] ?? 0) === segment);

/** Whether `candidate` is a post-release of `version`, which `>` does not admit. */
const isPostReleaseOf = (candidate: Pep440Version, version: Pep440Version): boolean =>
	candidate.is_postrelease &&
	candidate.epoch === version.epoch &&
	JSON.stringify([withoutTrailingZeros(candidate.release), candidate.pre]) ===
		JSON.stringify([withoutTrailingZeros(version.release), version.pre]);

const isExactly = (candidate: Pep440Version, version: Pep440Version): boolean =>
	version.local === null
		? Pep440.compare(candidate.public, version.public) === 0
		: compareRead(candidate, version) === 0;

// `<1.0` admits no prerelease of 1.0, and `.dev0` is the earliest there is.
const isBefore = (candidate: Pep440Version, version: Pep440Version): boolean =>
	Pep440.compare(
		candidate.public,
		version.is_prerelease ? version.public : `${version.public}.dev0`,
	) < 0;

const isAfter = (candidate: Pep440Version, version: Pep440Version): boolean => {
	if (Pep440.compare(candidate.public, version.public) <= 0) return false;
	return version.is_postrelease || version.is_devrelease || !isPostReleaseOf(candidate, version);
};

const compared = (
	operator: Extract<Clause, { _tag: "Compared" }>["operator"],
	candidate: Pep440Version,
	version: Pep440Version,
): boolean => {
	// A candidate's local version counts only where the clause names one.
	const order = Pep440.compare(candidate.public, version.public);
	switch (operator) {
		case "==":
			return isExactly(candidate, version);
		case "!=":
			return !isExactly(candidate, version);
		case "<=":
			return order <= 0;
		case ">=":
			return order >= 0;
		case "~=":
			return order >= 0 && startsWith(candidate, version.epoch, version.release.slice(0, -1));
		case "<":
			return isBefore(candidate, version);
		case ">":
			return isAfter(candidate, version);
	}
};

const holds = (
	clause: Clause,
	spellings: ReadonlyArray<string>,
	candidate: Pep440Version | undefined,
): boolean => {
	if (clause._tag === "Identity") {
		const wanted = clause.text.toLowerCase();
		return spellings.some((spelling) => spelling.toLowerCase() === wanted);
	}
	if (candidate === undefined) return false;
	if (clause._tag === "Compared") return compared(clause.operator, candidate, clause.version);
	const { epoch, release } = clause.prefix;
	return startsWith(candidate, epoch, release) !== clause.negated;
};

/**
 * Whether a specifier admits `version`, prereleases included: which of them
 * count is `selectMatching`'s to decide. Text PEP 440 cannot read satisfies
 * nothing but a `===` that spells it. A `===` compares against `spellings`, the
 * texts the version goes by.
 */
export const satisfies = (
	version: string,
	specifier: Specifier,
	spellings: ReadonlyArray<string> = [version],
): boolean => {
	const candidate = read(version);
	if (candidate === undefined && specifier.length === 0) return false;
	return specifier.every((clause) => holds(clause, spellings, candidate));
};

/** Whether a clause other than `!=` names a prerelease, which admits them to the whole set. */
const namesPrerelease = (specifier: Specifier): boolean =>
	specifier.some(
		(clause) =>
			clause._tag === "Compared" && clause.operator !== "!=" && clause.version.is_prerelease,
	);

/** Whether a specifier asks for a prerelease by name: a clause admits them, or a `===` spells one. */
export const asksForPrerelease = (specifier: Specifier): boolean =>
	namesPrerelease(specifier) ||
	specifier.some((clause) => clause._tag === "Identity" && isPrerelease(clause.text));

/** Whether a specifier is one `==` or `===` without a wildcard, which PEP 592 lets take a yanked version. */
export const pinsOneVersion = (specifier: Specifier): boolean => {
	const [only, ...rest] = specifier;
	if (only === undefined || rest.length > 0) return false;
	return only._tag === "Identity" || (only._tag === "Compared" && only.operator === "==");
};

/**
 * Whether a specifier is a pin of `version`, a version in normal form. A `===`
 * selects by a file's spelling, which `version` no longer holds, so it counts for
 * any spelling of that version: `===1.0.0` pins a `1.0`.
 */
export const pinsVersion = (specifier: Specifier, version: string): boolean => {
	const [only] = specifier;
	if (only === undefined || !pinsOneVersion(specifier)) return false;
	return only._tag === "Identity"
		? versionIdentity(only.text.toLowerCase()) === versionIdentity(version.toLowerCase())
		: satisfies(version, specifier);
};

/**
 * The versions of `candidates` a specifier admits, newest first. A prerelease
 * counts where `includePrerelease` says so, where the specifier names one, or
 * where no final release satisfies it. `spellingsOf` gives the texts a `===` compares each against.
 */
export const selectMatching = (
	candidates: ReadonlyArray<string>,
	specifier: Specifier,
	includePrerelease: boolean,
	spellingsOf: (version: string) => ReadonlyArray<string> = (version) => [version],
): ReadonlyArray<string> => {
	const matching = candidates.filter((version) =>
		satisfies(version, specifier, spellingsOf(version)),
	);
	const finals = matching.filter((version) => !isPrerelease(version));
	const selected =
		includePrerelease || namesPrerelease(specifier) || finals.length === 0 ? matching : finals;
	return selected.toSorted((a, b) => compareVersions(b, a));
};

/**
 * The final releases of `series` that stand for all of them against the
 * versions in `named`: for `3.9`, x.y.0, each patch of 3.9 that `named` holds
 * and those on either side of it, and one past the highest. A comparison with
 * any of `named` gives every answer it can give over the series on one of
 * these. Text PEP 440 cannot read names no patch.
 */
export const releasesOfSeries = (
	series: string,
	named: ReadonlyArray<string>,
): ReadonlyArray<string> => {
	const parts = series.split(".").map(Number);
	const patches = new Set([0]);
	for (const text of named) {
		const release = read(text)?.release ?? [];
		const patch = release[parts.length];
		if (patch === undefined || !parts.every((part, index) => release[index] === part)) continue;
		for (const near of [patch - 1, patch, patch + 1]) if (near >= 0) patches.add(near);
	}
	patches.add(Math.max(...patches) + 1);
	return [...patches].map((patch) => `${series}.${patch}`);
};

const namedBy = (specifier: Specifier): ReadonlyArray<string> =>
	specifier.map((clause) => {
		if (clause._tag === "Identity") return clause.text;
		return (clause._tag === "Prefix" ? clause.prefix : clause.version).public;
	});

/** Whether some final release in `series` satisfies `specifier`: for `3.9`, any 3.9.x. */
export const admitsSeries = (specifier: Specifier, series: string): boolean =>
	releasesOfSeries(series, namedBy(specifier)).some((release) => satisfies(release, specifier));
