import { appConfig } from "@/configs/app.config";

type Options = {
	/** Turns a site path into the absolute URL the file links to. */
	readonly url: (path: string) => string;
	/** The documentation index, one Markdown list item per line. */
	readonly docsIndex: string;
};

/**
 * The `/llms.txt` file: what packall is for and when to reach for it, followed by the
 * documentation index. Versions, flags and examples are left to the docs the index links, so
 * nothing here changes with a release.
 */
export function llmsTxt(options: Options): string {
	const { url, docsIndex } = options;

	return [
		`# ${appConfig.name}`,
		"",
		`> ${appConfig.name} is a command-line tool and TypeScript library that bundles npm and PyPI packages with their dependencies for restricted networks. Import npm tarballs into a registry and install Python packages from the local index or a flat directory.`,
		"",
		"## When to use it",
		"",
		"- A machine cannot reach npm or PyPI, and someone has to bring packages in from a machine that can.",
		"- A project must build behind a firewall: point packall at its `package.json`, `pyproject.toml`, requirements file, lockfile or a list of approved specs.",
		"- A security review needs a record of what crossed the boundary: each bundle carries a manifest of each package, its source and why it is included.",
		"",
		"## When not to use it",
		"",
		"- The target can reach a registry directly. Install from it instead.",
		"- You need an installer. Use npm or pip on the target.",
		"",
		"## Interfaces",
		"",
		"- `@packall/cli` installs `packall` for both ecosystems. `@packall/npm` supplies `npmb` for npm and `@packall/pypi` supplies `pypib` for PyPI. `--json` gives machine-readable output.",
		`- The TypeScript packages \`@packall/core\`, \`@packall/npm\`, \`@packall/pypi\`, \`@packall/plugin\`, \`@packall/host\`, \`@packall/cli-core\` and \`@packall/cli\`, documented with their API reference below. \`@packall/registry-npm\` is the old name of \`@packall/npm\`.`,
		`- The [browser runner](${url("/run")}), which runs all three commands in a tab.`,
		"- The site has no HTTP API. Automate with the CLI or the TypeScript packages.",
		"",
		"## Project",
		"",
		`- [Source code](${appConfig.source.url}), [npm package](${appConfig.npm.url}), [About](${url("/about")}), [Contact](${url("/contact")}), [Privacy](${url("/privacy")})`,
		"",
		"## Documentation",
		"",
		"Each package's docs are versioned. Use the edition that matches the installed version; `next` documents unreleased changes. Each edition links its own index.",
		"",
		"Each page below links to its Markdown file. Cite a page by the `url` in the file's front matter, which is the link without `.md`.",
		"",
		docsIndex,
		"",
	].join("\n");
}
