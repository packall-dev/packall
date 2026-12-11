/** What a command's `--help` and its refusals say about one ecosystem. */
export type EcosystemHelp = {
	/** The ecosystem as a sentence names it: `npm` in "Bundle npm packages". */
	readonly name: string;
	/**
	 * Specs in the ecosystem's own syntax, with no prefix, as the positional
	 * argument lists them: `lodash`, `react@18.2.0`.
	 */
	readonly specs: ReadonlyArray<string>;
	/** A package's bare name, shown behind the ecosystem's prefix: `react` in `npm:react`. */
	readonly package: string;
	/**
	 * The command that bundles this ecosystem alone, which a refusal names
	 * where the file it was given is this ecosystem's: `pypib`. Absent for one
	 * with none.
	 */
	readonly command?: string | undefined;
	/** The file name of the manifest `--file` reads: `package.json`. */
	readonly manifest: string;
	/**
	 * The ecosystem's text format, which `--file` reads whatever the file is
	 * called: `requirements.txt`. Absent for an ecosystem with none.
	 */
	readonly textFormat?: string | undefined;
	/**
	 * The `--lockfile` values that each require one tool's lockfile, which are
	 * the formats of the ecosystem's lockfiles: `npm`, `pnpm`, `bun`.
	 */
	readonly lockfileFormats: ReadonlyArray<string>;
	/** What `--prod` leaves out of the manifest, as an instruction: `skip devDependencies`. */
	readonly prod: string;
	/**
	 * A platform as the ecosystem names it in a vocabulary of its own, which
	 * `--platform` takes beside the shared one: `manylinux_2_28_x86_64`.
	 * Absent for an ecosystem with none.
	 */
	readonly platformTag?: string | undefined;
	/**
	 * How to keep an environment a run left out for a spec, as an instruction
	 * that ends a sentence: `name the interpreters with --python to keep one`.
	 * Absent for an ecosystem that leaves none out.
	 */
	readonly keepEnvironment?: string | undefined;
	/**
	 * How to make a bundle smaller than `--platform` alone can, as a clause the
	 * size threshold's messages list beside it: `name fewer interpreters with
	 * --python`. Absent for an ecosystem with no other way.
	 */
	readonly narrowEnvironments?: string | undefined;
};

/** An ecosystem's id, and what help says about it. */
export type HelpSource = { readonly id: string; readonly help: EcosystemHelp };

/** A command's ecosystems, the one a spec with no prefix belongs to first. */
export type CommandHelp = readonly [HelpSource, ...ReadonlyArray<HelpSource>];

/** `a`, `a or b`, `a, b or c`: a list as a sentence offers a choice from it. */
export const anyOf = (items: ReadonlyArray<string>): string =>
	items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`;

/** `a`, `a and b`, `a, b and c`. */
const allOf = (items: ReadonlyArray<string>): string =>
	items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

const unique = (items: ReadonlyArray<string>): ReadonlyArray<string> => [...new Set(items)];

const manifestsOf = (ecosystems: CommandHelp): ReadonlyArray<string> =>
	unique(ecosystems.map((ecosystem) => ecosystem.help.manifest));

/**
 * What the tool is for, in one line, at the top of `--help`.
 *
 * The same sentence as the README's opening, because both answer the same
 * question and two versions of it would drift.
 * "Complete dependency closure" is the load-bearing part: what sets the tool
 * apart from packing one package is that it follows the graph.
 */
export const commandDescription = (ecosystems: CommandHelp): string =>
	`Bundle ${allOf(ecosystems.map((ecosystem) => ecosystem.help.name))} packages and their complete ` +
	"dependency closure into tarballs you can carry " +
	"across an air gap and import into a registry on a restricted network.";

/** A package of an ecosystem as a spec names it from any other: `npm:react`. */
export const prefixedPackage = ({ id, help }: HelpSource): string => `${id}:${help.package}`;

/**
 * What the positional argument takes: the default ecosystem's example specs,
 * then one package of each other ecosystem under its prefix.
 */
export const specsDescription = ([first, ...others]: CommandHelp): string =>
	`Packages to bundle: ${[...first.help.specs, ...others.map(prefixedPackage)].join(", ")}`;

export const fileDescription = (ecosystems: CommandHelp): string => {
	const texts = unique(ecosystems.flatMap((ecosystem) => ecosystem.help.textFormat ?? []));
	return (
		`Read specs from a file: ${anyOf([...manifestsOf(ecosystems), ...texts].map((manifest) => `a ${manifest}`))} ` +
		"(bundles its dependencies) or a lockfile (bundles the versions it pins). " +
		"Detected by content, not extension"
	);
};

export const prodDescription = (ecosystems: CommandHelp): string =>
	ecosystems.map(({ help: own }) => `With --file <${own.manifest}>, ${own.prod}`).join(" · ");

export const lockfileDescription = (ecosystems: CommandHelp): string => {
	const formats = unique(ecosystems.flatMap((ecosystem) => ecosystem.help.lockfileFormats));

	return [
		`With --file <${manifestsOf(ecosystems).join("|")}>: detect finds a sibling lockfile (default)`,
		"off never does",
		...(formats.length === 0 ? [] : [`${anyOf(formats)} requires that one`]),
		"or pass a path",
	].join(" · ");
};

/** `a PyPI platform tag: manylinux_2_28_x86_64` for each ecosystem with a vocabulary of its own. */
export const platformTagsOf = (ecosystems: ReadonlyArray<HelpSource>): ReadonlyArray<string> =>
	ecosystems.flatMap(({ help: own }) =>
		own.platformTag === undefined ? [] : `a ${own.name} platform tag: ${own.platformTag}`,
	);

export const platformDescription = (ecosystems: CommandHelp): string => {
	const tags = platformTagsOf(ecosystems);
	return (
		"Platforms to bundle for: win32,linux (every arch) · linux-x64 · linux-x64-musl" +
		tags.map((tag) => ` · ${tag}`).join("") +
		" (default: all)"
	);
};

/** The files `--file` reads for one ecosystem, as its refusal of any other names them. */
export const inputFilesOf = (ecosystem: EcosystemHelp): string =>
	ecosystem.textFormat === undefined
		? `a ${ecosystem.manifest} or a lockfile`
		: `a ${ecosystem.manifest}, a ${ecosystem.textFormat} or a lockfile`;
