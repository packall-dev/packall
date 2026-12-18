import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { flagDescriptors } from "@packall/cli";
import { Setting } from "@packall/plugin";
import { Flags, PluginFlags } from "../src/features/docs/flags";

const reference = [
	...Object.values(Setting.Group).map((group) => renderToStaticMarkup(<Flags group={group} />)),
	renderToStaticMarkup(<PluginFlags />),
].join("");

it.each(flagDescriptors.map((flag) => flag.name))("lists --%s exactly once", (name) => {
	expect(reference.split(`>--${name}<`)).toHaveLength(2);
});

it("lists plugin flags under their plugin, not in the core groups", () => {
	const selection = renderToStaticMarkup(<Flags group={Setting.Group.Selection} />);

	expect.soft(selection).toContain(">--platform<");
	expect(selection).not.toContain(">--npm:optional<");
});

it("lists each plugin's groups in the order its flags first name them", () => {
	const html = renderToStaticMarkup(<PluginFlags />);
	const headings = [...html.matchAll(/<h([34])[^>]*>([^<]+)</g)].map(
		([, level, text]) => `${String(level)}:${String(text)}`,
	);

	expect(headings).toEqual([
		"3:npm",
		"4:input",
		"4:selection",
		"4:registry",
		"3:PyPI",
		"4:input",
		"4:registry",
		"4:selection",
	]);
});
