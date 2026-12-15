import npm from "@packall/npm/package.json" with { type: "json" };
import { Plugin } from "@packall/plugin";
import pypi from "@packall/pypi/package.json" with { type: "json" };

// Discovery reads only manifest data, even when the plugin has executable hooks.
export const displays = {
	npm: Plugin.parseDisplay(npm.packall.display),
	pypi: Plugin.parseDisplay(pypi.packall.display),
};
