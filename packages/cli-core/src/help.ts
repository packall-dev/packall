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
	/** Extra forms of `--registry` this ecosystem accepts besides a URL. */
	readonly registry?: string | undefined;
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

export type HelpSource = { readonly id: string; readonly help: EcosystemHelp };

/** A command's ecosystems, the one a spec with no prefix belongs to first. */
export type CommandHelp = readonly [HelpSource, ...ReadonlyArray<HelpSource>];

/** `a`, `a or b`, `a, b or c`: a list as a sentence offers a choice from it. */
export const anyOf = (items: ReadonlyArray<string>): string =>
	items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`;

/** `a`, `a and b`, `a, b and c`. */
export const allOf = (items: ReadonlyArray<string>): string =>
	items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

const unique = (items: ReadonlyArray<string>): ReadonlyArray<string> => [...new Set(items)];

const manifestsOf = (ecosystems: CommandHelp): ReadonlyArray<string> =>
	unique(ecosystems.map((ecosystem) => ecosystem.help.manifest));

export const commandDescription = (ecosystems: CommandHelp): string =>
	`Bundle ${allOf(ecosystems.map((ecosystem) => ecosystem.help.name))} packages with their dependencies ` +
	"for installation on a restricted network.";

/** A package of an ecosystem as a spec names it from any other: `npm:react`. */
const prefixedPackage = ({ id, help }: HelpSource): string => `${id}:${help.package}`;

const valueRouting = (ecosystems: CommandHelp, prefix: string) => {
	const [first] = ecosystems;
	const fallback =
		ecosystems.length === 1
			? `Unprefixed values still use ${first.help.name}.`
			: `Unprefixed values use ${first.id} unless you set --ecosystem.`;
	return { label: "Ecosystem prefix", help: `${prefix} ${fallback}` };
};

export const specRouting = (ecosystems: CommandHelp) => {
	const example = anyOf(ecosystems.map(prefixedPackage));
	return valueRouting(
		ecosystems,
		ecosystems.length === 1
			? `Only the ${ecosystems[0].id}: prefix works, as in ${example}.`
			: `Use {ecosystem}: as in ${example}.`,
	);
};

export const forceSpecHelp = (ecosystems: CommandHelp) => {
	const description =
		"Always replace this spec, whatever --force says about the rest. Repeat the flag for each spec";
	if (ecosystems.length === 1) return { description, routing: specRouting(ecosystems) };

	const example = ecosystems
		.slice(0, 2)
		.map((source) => `--force-spec ${prefixedPackage(source)}`)
		.join(" ");
	return {
		description: `${description}, e.g. ${example}`,
		routing: valueRouting(ecosystems, "Prefix each spec separately."),
	};
};

export const registryHelp = (ecosystems: CommandHelp) => {
	const example = `${ecosystems[0].id}:https://mirror.example/`;
	return {
		description: [
			`Override the registry, e.g. ${example}. Repeatable.`,
			...ecosystems.flatMap(({ help }) => help.registry ?? []),
		].join(" "),
		routing: valueRouting(ecosystems, "Put the prefix before the entire registry value."),
	};
};

/**
 * The positional argument introduces the prefix shared by the marked flags.
 */
export const specsDescription = (help: CommandHelp): string => {
	const routing = specRouting(help);
	return `[${routing.label}] ${routing.help} Packages to bundle: ${help[0].help.specs.join(", ")}`;
};

export const fileDescription = (ecosystems: CommandHelp): string => {
	const texts = unique(ecosystems.flatMap((ecosystem) => ecosystem.help.textFormat ?? []));
	const inputs = [...manifestsOf(ecosystems), ...texts, "lockfile"];
	return (
		"Read package inputs for the default ecosystem. Supported inputs include " +
		`${anyOf(inputs.map((file) => `a ${file}`))}. A lockfile pins versions`
	);
};

export const prodDescription = (ecosystems: CommandHelp): string =>
	ecosystems.map(({ help: own }) => `With --file <${own.manifest}>, ${own.prod}`).join(" · ");

export const lockfileDescription = (ecosystems: CommandHelp): string => {
	const formats = unique(ecosystems.flatMap((ecosystem) => ecosystem.help.lockfileFormats));

	return [
		`With --file <${manifestsOf(ecosystems).join("|")}>: detect looks beside the manifest and in parent directories (default)`,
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
