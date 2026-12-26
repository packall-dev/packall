import { Host } from "@packall/host";
import { npmPlugin } from "@packall/npm/plugin";
import { Plugin } from "@packall/plugin";
import { pypiPlugin } from "@packall/pypi/plugin";
import type { Scenario } from "./scenario";

export function forbidden(): never {
	throw new Error("Inspection cannot execute a plugin");
}

const npm = Plugin.make({
	...npmPlugin.metadata,
	settings: npmPlugin.settings,
	rules: forbidden,
	registry: forbidden,
});
const pypi = Plugin.make({
	...pypiPlugin.metadata,
	settings: pypiPlugin.settings,
	capabilities: ["plan"],
	experimental: [{ id: "plan", capabilities: ["plan"] }],
	rules: forbidden,
	registry: forbidden,
});

export function inspect(scenario: Scenario, uv: Plugin.Any): Host.Inspection | string {
	const { registration, ecosystem, specs, policy, approve, strict, file, preview, peer, frozen } =
		scenario;
	const alongside = registration === "alongside" || registration === "both";
	const override = registration === "replace" || registration === "both";
	const python = ["pypi", pypi, { aliases: ["py"], experimental: true }] as const;
	const plugins: Host.Entry[] = [["npm", npm, { aliases: ["js"] }], python];
	if (alongside) plugins.push(["uv", uv]);
	if (registration === "duplicate") plugins.push(python);
	try {
		const host = Host.make({
			toolVersion: "1",
			default: "npm",
			plugins,
			overrides: override ? [["pypi", uv]] : [],
			experimentalFeatures: ["preview"],
		});
		return host.inspect({
			ecosystem,
			specs: specs.map(({ spec, skipped }) => (skipped ? { spec, skipped } : spec)),
			inputs: file ? [{ kind: "file" }] : [],
			options: {
				...(peer && { npm: { peer: false } }),
				...(frozen && { [override ? "pypi" : "uv"]: { frozen: true } }),
			},
			experimentalPolicy: policy,
			experimental: approve,
			experimentalStrict: strict,
			...(preview && {
				hostFeatures: ["preview"],
				capabilities: { pypi: ["plan"], ...(alongside && { uv: ["plan"] }) },
			}),
		});
	} catch (error) {
		if (error instanceof TypeError && error.message.startsWith("Duplicate registration"))
			return error.message;
		throw error;
	}
}
