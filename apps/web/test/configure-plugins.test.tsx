import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { descriptors } from "@packall/cli";
import npmManifest from "@packall/npm/package.json" with { type: "json" };
import { Setting } from "@packall/plugin";
import pypiManifest from "@packall/pypi/package.json" with { type: "json" };
import type { FlagKey, FlagValue } from "../src/features/runner/command";
import { flagEntries, flagForBuild } from "../src/features/runner/command";
import { ControlRow, FlagControl } from "../src/features/runner/controls";
import { controlByFlag } from "../src/features/runner/flag-controls";
import { PluginDetails } from "../src/features/runner/plugin-details";
import { coreEntries, runnerPlugins, sectionsOf } from "../src/features/runner/plugins";
import { SectionToggle } from "../src/features/runner/section-toggle";
import { TooltipProvider } from "../src/ui/components/tooltip";

const [npm] = runnerPlugins;

it("lists every registered plugin with its own version and flags", () => {
	expect(
		runnerPlugins.map(({ id, version, isExperimental, flags }) => ({
			id,
			version,
			isExperimental,
			flags,
		})),
	).toEqual([
		{
			id: "npm",
			version: npmManifest.version,
			isExperimental: false,
			flags: ["npmFile", "npmLockfile", "optional", "peer", "npmrc", "rewriteTarballHost"],
		},
		{
			id: "pypi",
			version: pypiManifest.version,
			isExperimental: true,
			flags: ["pypiFile", "pypiLockfile", "python", "sdist"],
		},
	]);
});

it.each(["npm", "pypi"])("names the core flags %s reads, --registry first", (id) => {
	expect(runnerPlugins.find((entry) => entry.id === id)?.coreFlags).toEqual([
		"registry",
		"prod",
		"platform",
		"timeout",
		"retries",
		"registryFallback",
	]);
});

it.each(["optional", "python", "npmFile", "pypiLockfile"] as const)(
	"keeps --%s out of the core groups",
	(key) => {
		expect(coreEntries.map(([other]) => other)).not.toContain(key);
	},
);

it("lists --prod under Selection", () => {
	expect(descriptors.prod.group).toBe(Setting.Group.Selection);
});

it("shows two core flags and keeps the rest behind a disclosure", () => {
	if (npm === undefined) throw new Error("npm is registered");
	const html = renderToStaticMarkup(<PluginDetails plugin={npm} onJump={() => {}} />);

	expect.soft(html).toContain(">--registry<");
	expect.soft(html).toContain(">--prod<");
	expect.soft(html).toMatch(/aria-expanded="false"[^>]*>and 4 more/);
	expect.soft(html).toContain(`>v${npmManifest.version}<`);
	expect(html).not.toContain("site build");
});

it("opens About in the side column and keeps Details closed inline", () => {
	if (npm === undefined) throw new Error("npm is registered");
	const html = renderToStaticMarkup(<PluginDetails plugin={npm} onJump={() => {}} />);

	expect.soft(html).toMatch(/aria-expanded="true"[^>]*>(?:(?!<\/button>).)*About npm/);
	expect(html).toMatch(/aria-expanded="false"[^>]*>(?:(?!<\/button>).)*Details/);
});

const row = (isOwnerShown: boolean) =>
	renderToStaticMarkup(
		<TooltipProvider>
			<ControlRow
				descriptor={flagForBuild(descriptors.python)}
				isDisabled={false}
				isOwnerShown={isOwnerShown}
			>
				<input />
			</ControlRow>
		</TooltipProvider>,
	);

it("leaves the owner tag off a row under its plugin's name", () => {
	expect.soft(row(true)).toContain("PyPI</span>");
	expect(row(false)).not.toContain("PyPI</span>");
});

it("dims a plugin flag's prefix and colours it as its ecosystem on hover", () => {
	expect(row(false)).toMatch(
		/--<span class="text-blue-800 dark:text-blue-300"><span class="[^"]*text-terminal-dim[^"]*group-hover\/row:text-current[^"]*">pypi:<\/span><\/span>python/,
	);
});

const valueByKey: Partial<Record<FlagKey, FlagValue>> = {
	platform: ["linux", "win32"],
	timeout: 30,
	retries: 2,
	prod: true,
};

/** The control a jump to `key` lands in, rendered with a value already set. */
const control = (key: FlagKey) => {
	const descriptor = flagEntries.find(([other]) => other === key)?.[1];
	if (descriptor === undefined) throw new Error(`${key} is a flag`);
	const Control = controlByFlag[key] ?? FlagControl;

	return renderToStaticMarkup(
		<Control
			descriptor={descriptor}
			isDisabled={false}
			value={valueByKey[key]}
			onAttach={() => {}}
			onChange={() => {}}
		/>,
	);
};

const jumpTargets = (html: string) => html.match(/<[^>]*\sdata-jump-target[\s=>][^>]*>/g) ?? [];

// Core > Input's link for each plugin jumps to its first flag, its manifest.
it.each(runnerPlugins.map((entry) => [entry.id, entry.flags[0]] as const))(
	"names --%s:file in the control a reader link focuses",
	(id, key) => {
		const descriptor = flagEntries.find(([other]) => other === key)?.[1];
		if (descriptor === undefined) throw new Error(`${String(key)} is a flag`);
		const html = renderToStaticMarkup(
			<FlagControl
				descriptor={flagForBuild(descriptor)}
				isDisabled={false}
				value={undefined}
				onAttach={() => {}}
				onChange={() => {}}
			/>,
		);

		expect(jumpTargets(html).join("")).toContain(`aria-label="attach a file…, --${id}:file"`);
	},
);

const pluginCoreFlags = [...new Set(runnerPlugins.flatMap((entry) => entry.coreFlags))];

it.each(pluginCoreFlags)("lands a jump to --%s on one control that edits it", (key) => {
	const targets = jumpTargets(control(key));

	expect.soft(targets).toHaveLength(1);
	expect(targets.join("")).not.toMatch(/aria-label="remove /);
});

it("lands a jump to --platform on its entry, past the chips already set", () => {
	const html = control("platform");

	expect.soft(html).toContain('aria-label="remove linux"');
	expect(jumpTargets(html)).toEqual([
		expect.stringMatching(/^<input[^>]*aria-label="--platform"/),
	]);
});

it.each(["timeout", "retries"] as const)("names the --%s input for its flag", (key) => {
	expect(jumpTargets(control(key))).toEqual([
		expect.stringMatching(new RegExp(`^<input[^>]*aria-label="--${key}"`)),
	]);
});

it.each([
	["prod", "prod"],
	["registryFallback", "registry-fallback"],
] as const)("names the --%s choice for its flag", (key, name) => {
	const [group] = control(key).match(/<[^>]*role="(?:group|switch)"[^>]*>/) ?? [];

	expect(group).toContain(`aria-label="--${name}"`);
});

it.each([
	[
		"npm",
		[
			{ group: Setting.Group.Input, keys: ["npmFile", "npmLockfile"] },
			{ group: Setting.Group.Selection, keys: ["optional", "peer"] },
			{ group: Setting.Group.Registry, keys: ["npmrc", "rewriteTarballHost"] },
		],
	],
	[
		"pypi",
		[
			{ group: Setting.Group.Input, keys: ["pypiFile", "pypiLockfile"] },
			{ group: Setting.Group.Selection, keys: ["python", "sdist"] },
		],
	],
])("lists %s's flags under the groups its descriptors name", (id, sections) => {
	const plugin = runnerPlugins.find((entry) => entry.id === id);

	expect.soft(plugin?.sections).toEqual(sections);
	expect(plugin?.sections.flatMap(({ keys }) => keys)).toEqual(plugin?.flags);
});

it("puts a plugin's own group where its first flag is", () => {
	const entries = [
		["file", { group: Setting.Group.Input }],
		["vendored", { group: "Vendoring" }],
		["optional", { group: Setting.Group.Selection }],
		["vendorDir", { group: "Vendoring" }],
	] as const;

	expect(sectionsOf(entries)).toEqual([
		{ group: Setting.Group.Input, keys: ["file"] },
		{ group: "Vendoring", keys: ["vendored", "vendorDir"] },
		{ group: Setting.Group.Selection, keys: ["optional"] },
	]);
});

it.each([true, false])(
	"states whether a section is open (%s) and its count on its heading's button",
	(isOpen) => {
		const html = renderToStaticMarkup(
			<SectionToggle controls={"body"} count={2} isOpen={isOpen} onToggle={() => {}}>
				Vendoring
			</SectionToggle>,
		);

		const button = html.match(/^<h3[^>]*>(<button[^>]*>)/)?.[1];
		expect.soft(button).toContain('aria-controls="body"');
		expect.soft(button).toContain(`aria-expanded="${String(isOpen)}"`);
		expect.soft(button).toContain('type="button"');
		expect.soft(html).toContain("2 set");
		expect(html.includes("-rotate-90")).toBe(!isOpen);
	},
);
