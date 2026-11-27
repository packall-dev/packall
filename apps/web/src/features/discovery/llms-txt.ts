import { appConfig } from "@/configs/app.config";

type Options = {
	/** Turns a site path into the absolute URL the file links to. */
	readonly url: (path: string) => string;
	/** Each package's default documentation edition, keyed by package directory. */
	readonly editions: Readonly<Record<string, string>>;
	/** The documentation index, one Markdown list item per line. */
	readonly docsIndex: string;
};

const link = (title: string, href: string, about: string) => `- [${title}](${href}): ${about}`;

/**
 * The `/llms.txt` file: what packall is for, when to reach for it, and links an agent can act
 * on, followed by the documentation index.
 *
 * Throws when `editions` lacks a package the file links to, so a build fails instead of
 * publishing a link to a page that does not exist.
 */
export function llmsTxt(options: Options): string {
	const { url, editions, docsIndex } = options;
	const edition = (pkg: string, rest = "") => {
		const version = editions[pkg];
		if (version === undefined) throw new Error(`no documentation edition for ${pkg}`);
		return url(`/docs/${pkg}/versions/${version}${rest}`);
	};

	return [
		`# ${appConfig.name}`,
		"",
		`> ${appConfig.name} is a command-line tool and TypeScript library that bundles npm packages and their complete dependency closure into tarballs, checking each against the registry's checksum when the registry advertises one. You carry the tarballs onto a restricted or air-gapped network and import them into a registry there, such as Artifactory, Nexus or Verdaccio.`,
		"",
		"## When to use it",
		"",
		"- A machine cannot reach registry.npmjs.org, and someone has to bring npm packages in from a machine that can.",
		"- A project must build behind a firewall: point `--file` at its `package.json`, a list of approved specs, or an npm, pnpm or bun lockfile. A lockfile pins the whole closure; ranges and dist-tags without one resolve when the command runs.",
		"- A security review needs a record: every bundle carries `bundle-manifest.json`, which lists each package's version, integrity string, source URL and the reason it is included.",
		"- The target machine runs a different OS or CPU: optional dependencies for every platform are included by default, and `--platform` narrows them.",
		"",
		"## When not to use it",
		"",
		"- The target can reach a registry directly. Install from it with npm instead.",
		"- Reaching the source registry needs an HTTP proxy. packall reads neither `proxy` nor `https-proxy` from `.npmrc`, nor `HTTP_PROXY` or `HTTPS_PROXY`.",
		"- The packages are not npm packages. The published releases read npm-protocol registries only.",
		"- You need packages installed on the target directly. A bundle is imported into a registry first, and npm installs from that registry.",
		"",
		"## Interfaces",
		"",
		`- Command line: \`npx @packall/cli <spec>...\`, or \`npm i -g @packall/cli\`, which installs \`packall\` and the alias \`npmb\`. Needs Node.js 20.11 or later.`,
		link(
			"Browser runner",
			url("/run"),
			"the real CLI in a browser tab. Nothing is installed or uploaded, and the bundles can be downloaded.",
		),
		`- TypeScript: \`@packall/cli\` runs the command from code, \`@packall/core\` is the registry-agnostic engine, and \`@packall/registry-npm\` is its npm-protocol backend.`,
		"- The site has no HTTP API. Automate with the CLI, using `--json` for machine-readable output, or with the TypeScript packages.",
		"",
		"## Examples",
		"",
		"```bash",
		"packall react@19.2.8 --dry-run            # resolve and report, download nothing",
		"packall react@19.2.8 --out ./bundles      # one package and everything it needs",
		"packall react@19.2.8 react-dom@19.2.8     # several, sharing one deduplicated download",
		"packall --file package.json --prod        # a project's production dependencies",
		"packall --file pnpm-lock.yaml             # exactly what a lockfile pins",
		"packall --all-versions react@^18          # every published version in a range",
		"packall tsdown --platform linux-x64-musl  # native binaries for one platform only",
		"packall --file package.json --yes --json > report.json  # CI, JSON summary on stdout",
		"```",
		"",
		"Quote specs that contain `^` or start with `@` so the shell leaves them alone.",
		"",
		"## Start here",
		"",
		`Package links point at the newest documented edition of each package: @packall/cli ${editions.cli}, @packall/core ${editions.core} and @packall/registry-npm ${editions["registry-npm"]}. During a release the docs can be ahead of npm, so check \`npm view @packall/cli version\`; if it is older, use that version's pages in the index under Documentation.`,
		"",
		link(
			"Getting started",
			url("/docs/getting-started"),
			"bundle a package, inspect it, import it.",
		),
		link(
			"CLI options",
			edition("cli", "/reference/cli"),
			"every flag, grouped the way `--help` groups them.",
		),
		link(
			"JSON output",
			edition("cli", "/reference/json"),
			"the shape `--json` writes to stdout.",
		),
		link(
			"Running in CI",
			url("/docs/guides/ci"),
			"non-interactive runs and reproducible bundles.",
		),
		link(
			"Importing a bundle",
			url("/docs/guides/importing"),
			"Artifactory, Nexus, Verdaccio and other npm registries.",
		),
		link(
			"Private registries",
			url("/docs/guides/private-registries"),
			"`.npmrc` credentials, scoped registries and internal CAs.",
		),
		link(
			"Troubleshooting",
			url("/docs/troubleshooting"),
			"what each named error means and what to do about it.",
		),
		link(
			"@packall/cli API",
			edition("cli", "/api"),
			"run the command or read its flag definitions from code.",
		),
		link("@packall/core API", edition("core", "/api"), "the engine's exports."),
		link(
			"@packall/core integration",
			edition("core", "/integration"),
			"use the engine from your own code.",
		),
		link(
			"@packall/registry-npm API",
			edition("registry-npm", "/api"),
			"the npm backend's exports.",
		),
		"",
		"## Limitations",
		"",
		"- The browser runner keeps downloads and bundles in a fixed-size filesystem in the tab. A large bundle has to be narrowed with `--platform`, split over several runs, or made with the CLI, which writes to disk.",
		"- yarn lockfiles and bun's binary `bun.lockb` cannot be read.",
		"- Security fixes go into the latest published 0.x release only.",
		"",
		"## Project",
		"",
		link("Source code", appConfig.source.url, "GitLab repository, MIT licence."),
		link("npm package", appConfig.npm.url, "`@packall/cli`, published with provenance."),
		link("About", url("/about"), "what packall is and how it is maintained."),
		link("Contact", url("/contact"), "issues, documentation feedback and security reports."),
		link("Privacy", url("/privacy"), "what this site counts. The CLI sends no telemetry."),
		"",
		"## Documentation",
		"",
		"Each package's docs are versioned, one edition per documented release. `next` documents unreleased changes.",
		"",
		docsIndex,
		"",
	].join("\n");
}
