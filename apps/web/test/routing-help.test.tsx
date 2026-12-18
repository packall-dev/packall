import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { bundleCommandInput, descriptors } from "@packall/cli";
import { displays } from "../scripts/icons/registrations";
import { defaultValues, flagEntries, flagForBuild } from "../src/features/runner/command";
import { ConfigurePanel } from "../src/features/runner/configure-panel";
import { CommandBlock, WorkspaceDetails } from "../src/features/runner/context-rail";
import { ControlRow, FlagControl } from "../src/features/runner/controls";
import { WorkspaceProvider } from "../src/features/runner/workspace";
import { TooltipProvider } from "../src/ui/components/tooltip";

it("explains prefixes at the packages input and distinguishes spec lines from paths", () => {
	const html = renderToStaticMarkup(
		<TooltipProvider>
			<WorkspaceProvider>
				<WorkspaceDetails />
				<ConfigurePanel />
			</WorkspaceProvider>
		</TooltipProvider>,
	);
	const id = html.match(/aria-describedby="([^"]+)"[^>]*aria-label="Packages"/)?.[1];
	expect(id).toBeDefined();
	expect(html).toContain(`id="${id}"`);
	expect(html).toContain("npm:react or pypi:requests==2.32.3");
	expect(html).toContain("Unprefixed values use npm unless you set --ecosystem");
	expect.soft(html).toContain(">Ecosystem prefix: <");
	expect.soft(html.match(/aria-label="Ecosystem prefix"/g)).toHaveLength(1);
	expect.soft(html).toContain('aria-label="Ecosystem prefix per line"');
	expect(html).toContain("never the file path");
});

it("names Bash in the command heading and the copy button's accessible label", () => {
	const html = renderToStaticMarkup(
		<TooltipProvider>
			<WorkspaceProvider>
				<CommandBlock />
			</WorkspaceProvider>
		</TooltipProvider>,
	);
	expect(html).toContain("Bash command</h2>");
	expect(html).toContain('aria-label="Copy the Bash command"');
});

it("keeps icon discovery in sync with the command's ecosystems", () => {
	const ids = bundleCommandInput.ecosystems.map((plugin) => plugin.id);
	expect(Object.keys(displays).toSorted()).toEqual(ids.toSorted());
});

it.each([
	["optional", "npm", "lucide-package", "text-red-800 dark:text-red-300"],
	["python", "PyPI", "/runner-icons/", "text-blue-800 dark:text-blue-300"],
] as const)("shows the owner of --%s in both themes", (key, label, icon, color) => {
	const html = renderToStaticMarkup(
		<TooltipProvider>
			<ControlRow descriptor={descriptors[key]} isDisabled={false}>
				<input />
			</ControlRow>
		</TooltipProvider>,
	);
	expect(html).toContain(icon);
	expect(html).toContain(color);
	expect(html).toContain(`${label}</span>`);
});

it.each(["npm", "pypi"])(
	"labels the selected %s reader and qualifies the other reader",
	(ecosystem) => {
		const other = ecosystem === "npm" ? "pypi" : "npm";
		const readers = flagEntries.flatMap(([key, flag]) =>
			key.endsWith("File") && flag.ecosystem !== undefined ? [flag] : [],
		);
		const lockfiles = flagEntries.flatMap(([key, flag]) =>
			key.endsWith("Lockfile") ? [flag] : [],
		);
		const html = renderToStaticMarkup(
			<TooltipProvider>
				{[...readers, ...lockfiles].map((flag) => (
					<ControlRow
						key={flag.ecosystem + flag.name}
						descriptor={flagForBuild(flag, ecosystem)}
						isDisabled={false}
					>
						<input />
					</ControlRow>
				))}
			</TooltipProvider>,
		);
		expect.soft(html).toContain(">--" + other + ":file<");
		expect.soft(html).toContain(">--" + other + ":lockfile<");
		expect.soft(html.match(/>-f</g)).toHaveLength(1);
		expect.soft(html).toContain("Requires --" + other + ":file.");
		expect
			.soft(flagForBuild(descriptors.python, ecosystem).name)
			.toBe(ecosystem === "pypi" ? "python" : "pypi:python");
		expect(flagForBuild(descriptors.optional, ecosystem).name).toBe(
			ecosystem === "npm" ? "optional" : "npm:optional",
		);
	},
);

it("points Core > Input to each plugin's readers rather than listing them", () => {
	const html = renderToStaticMarkup(
		<TooltipProvider>
			<WorkspaceProvider>
				<ConfigurePanel />
			</WorkspaceProvider>
		</TooltipProvider>,
	);
	expect.soft(html).toContain(">--config<");
	expect.soft(html).toContain("Manifests and lockfiles, under each plugin:");
	expect.soft(html).not.toContain(">--file<");
	expect(html).not.toContain(":file<");
});

it("marks the routed flags only", () => {
	expect(flagEntries.flatMap(([key, flag]) => (flag.routing ? key : []))).toEqual([
		"spec",
		"specFile",
		"registry",
		"forceSpec",
	]);
});

it.each(["spec", "specFile", "registry", "forceSpec"] as const)(
	"tags --%s with the prefix and keeps the rule out of its description",
	(key) => {
		const descriptor = descriptors[key];
		const html = renderToStaticMarkup(
			<TooltipProvider>
				<ControlRow descriptor={descriptor} isDisabled={false}>
					<input />
				</ControlRow>
			</TooltipProvider>,
		);
		const hint = html.match(/aria-label="([^"]*)"[^>]*>i</)?.[1];

		expect.soft(html).toContain(">{eco}:<");
		expect.soft(hint).toBeDefined();
		expect(hint).not.toContain(descriptor.routing.help);
	},
);

it.each(["registry", "forceSpec"] as const)("describes the prefix on the --%s input", (key) => {
	const descriptor = descriptors[key];
	const html = renderToStaticMarkup(
		<TooltipProvider>
			<ControlRow descriptor={descriptor} isDisabled={false}>
				<FlagControl
					descriptor={descriptor}
					isDisabled={false}
					value={defaultValues[key]}
					onAttach={() => {}}
					onChange={() => {}}
				/>
			</ControlRow>
		</TooltipProvider>,
	);
	expect.soft(html).toContain('aria-label="Ecosystem prefix"');
	const description = html.match(/aria-description="([^"]+)"/)?.[1];
	expect(description).toContain(descriptor.routing.help);
	expect(description).toContain(
		key === "registry"
			? "npm:https://mirror.example/"
			: "--force-spec npm:react --force-spec pypi:requests==2.32.3",
	);
});
