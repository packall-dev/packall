import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { descriptors } from "@packall/cli";
import npmManifest from "@packall/npm/package.json" with { type: "json" };
import pypiManifest from "@packall/pypi/package.json" with { type: "json" };
import { previewChannel } from "../src/configs/preview-channel";
import { ControlRow } from "../src/features/runner/controls";
import { PluginDetails } from "../src/features/runner/plugin-details";
import { coreEntries, runnerPlugins } from "../src/features/runner/plugins";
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
			flags: ["optional", "peer", "npmrc", "rewriteTarballHost"],
		},
		{
			id: "pypi",
			version: pypiManifest.version,
			isExperimental: true,
			flags: ["python", "sdist"],
		},
	]);
});

it("names the core flags behind each shared run option", () => {
	expect(npm?.coreFlags).toEqual(["prod", "platform", "timeout", "retries", "registryFallback"]);
});

it("keeps plugin flags out of the core groups and each reader in them", () => {
	const keys = coreEntries.map(([key]) => key);

	expect.soft(keys).not.toContain("optional");
	expect.soft(keys).not.toContain("python");
	expect.soft(keys).toContain("npmFile");
	expect(keys).toContain("pypiLockfile");
});

it("shows two core flags and keeps the rest behind a disclosure", () => {
	if (npm === undefined) throw new Error("npm is registered");
	const html = renderToStaticMarkup(<PluginDetails plugin={npm} onJump={() => {}} />);

	expect.soft(html).toContain(">--prod<");
	expect.soft(html).toContain(">--platform<");
	expect.soft(html).toMatch(/aria-expanded="false"[^>]*>and 3 more/);
	expect.soft(html).toContain(`>v${npmManifest.version}<`);
	expect(html).not.toContain("site build");
});

const row = (isOwnerShown: boolean) =>
	renderToStaticMarkup(
		<TooltipProvider>
			<ControlRow
				descriptor={descriptors.python}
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

it.each([
	["preview", "next", "next"],
	["preview", "feature/yl-241", "preview"],
	["preview", undefined, "preview"],
	["production", "main", ""],
	["production", "next", ""],
	["development", "next", ""],
	[undefined, "next", ""],
] as const)("reads VERCEL_ENV %s on %s as %j", (environment, ref, expected) => {
	expect(previewChannel(environment, ref)).toBe(expected);
});
