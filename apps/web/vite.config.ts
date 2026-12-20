import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { envStyle } from "env.style/vite";
import { fumadocsMdx } from "fumadocs-mdx/vite";
import { nitro } from "nitro/vite";
import { defineConfig, loadEnv } from "vite";

import {
	visibleFiles,
	contentMode,
	contentOutput,
	collectionGlobs,
	contentSources,
} from "./scripts/content.ts";
import { analyticsDeployment } from "./src/configs/analytics-deployment.ts";
import { codeColors } from "./src/configs/code-colors.ts";
import { previewDeployment } from "./src/configs/preview-deployment.ts";

/**
 * Where env.style writes the tinted favicon, which its dev middleware also answers on. The package
 * does not export it.
 */
const tintedIconHref = "/__envstyle/icon.png";

/** The tile in `public/favicon.svg`, which the tint has to leave alone. */
const iconTileColor = "#0f1218";

/**
 * Every page except files under `/assets/` and `/api/`, and anything ending in
 * a file extension. A version segment such as `0.6.1` ends in a digit, which
 * is not an extension.
 */
const pagePaths = String.raw`^/(?!assets/|api/)(?!.*\.[A-Za-z][A-Za-z0-9]*$).*$`;

/**
 * `pattern` matching its letters in either case. Media types are
 * case-insensitive, and the pattern has to work without regex flags.
 */
const caseless = (pattern: string) =>
	pattern.replaceAll(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);

/**
 * Vercel routes, placed ahead of the ones Nitro writes. The prerendered pages
 * are served as static HTML before any function runs, so a request that names
 * Markdown in `Accept` is sent to the server function, whose request
 * middleware weighs the header and answers in Markdown or HTML. `/__server` is
 * the name Nitro gives that function. A route literal would fail the type
 * check: Nitro's type for these routes leaves out `has`.
 */
const markdownRoutes = [
	{ src: pagePaths, headers: { Vary: "Accept" }, continue: true },
	{
		src: pagePaths,
		has: [{ type: "header", key: "accept", value: `.*${caseless("text/(?:x-)?markdown")}.*` }],
		dest: "/__server",
	},
];

const docsDir = new URL("./content/docs/", import.meta.url);

const editionPaths = readdirSync(docsDir, { withFileTypes: true }).flatMap((entry) => {
	const versionsDir = new URL(`${entry.name}/versions/`, docsDir);
	if (!entry.isDirectory() || !existsSync(versionsDir)) return [];

	return readdirSync(versionsDir, { withFileTypes: true }).flatMap((version) =>
		// A retired package can leave an empty next directory after generation.
		version.isDirectory() && existsSync(new URL(`${version.name}/meta.json`, versionsDir))
			? `/docs/${entry.name}/versions/${version.name}`
			: [],
	);
});

/**
 * `/docs/<package>`, which redirects to the package's default edition. Prerendering follows the
 * redirect and saves the target's HTML and router state under this URL, which then fails to
 * hydrate. Left out, the server answers each request with the redirect itself.
 */
const packageEntryPaths = new Set(
	readdirSync(docsDir, { withFileTypes: true }).flatMap((entry) => {
		const meta = new URL(`${entry.name}/meta.json`, docsDir);
		if (!entry.isDirectory() || !existsSync(meta)) return [];

		return JSON.parse(readFileSync(meta, "utf8")).root === "package"
			? `/docs/${entry.name}`
			: [];
	}),
);

export default defineConfig((config) => {
	const { mode } = config;
	// `loadEnv` rather than `process.env`, because this file is type-checked without the Node
	// globals. The empty prefix returns the unprefixed Vercel variables, and only the `define`
	// below passes any of them to the client.
	const env = loadEnv(mode, ".", "");

	// env.style's own precedence, with `mode` in place of `command`. A `vite build` resolves this
	// config a second time with `command: "serve"` for the prerender, which would tint a production
	// build. The answer is needed twice, so it is decided here and passed to the plugin as
	// `environment`.
	const environment = env.ENV_STYLES_ENV ?? env.VERCEL_TARGET_ENV ?? env.VERCEL_ENV ?? mode;

	const visibility = contentMode(config, env);
	const output = contentOutput(visibility);
	const includeDrafts = visibility !== "public";
	const docsFiles = visibleFiles(fileURLToPath(docsDir), includeDrafts);
	const blogFiles = visibleFiles(
		fileURLToPath(new URL("./content/blog/", import.meta.url)),
		includeDrafts,
	);
	const docsPagePaths = docsFiles.map((file) =>
		`/docs/${file.replace(/\.mdx?$/, "").replace(/(?:^|\/)index$/, "")}`.replace(/\/$/, ""),
	);

	const tinted = environment !== "production";

	// The origin the link-preview tags are absolute against, because no scraper resolves a relative
	// `og:image`. The `VITE_`-prefixed copies of these variables exist only under Vercel's Vite
	// preset, which this app does not use. A preview deployment names itself, so its own images are
	// fetched.
	const host =
		environment === "production"
			? env.VERCEL_PROJECT_PRODUCTION_URL
			: (env.VERCEL_BRANCH_URL ?? env.VERCEL_PROJECT_PRODUCTION_URL);

	const siteUrl = host ? `https://${host}` : "";

	// The branch name, despite the `COMMIT` in the variable's. The SHA is `VERCEL_GIT_COMMIT_SHA`.
	const branch = env.VERCEL_GIT_COMMIT_REF ?? "local";

	const analytics = analyticsDeployment(branch, env.VERCEL === "1", env.VITE_UMAMI_WEBSITE_ID);

	// `VERCEL_ENV`, not `environment`, so setting `ENV_STYLES_ENV` to check a
	// tint does not add a preview banner.
	const preview = previewDeployment(
		env.VERCEL_ENV,
		env.VERCEL_GIT_COMMIT_REF,
		env.VERCEL_GIT_COMMIT_SHA,
	);

	return {
		...output.vite,
		resolve: {
			tsconfigPaths: true,
		},
		// env.style tints the favicon outside production and rewrites the `<link rel="icon">` in
		// `index.html`. The head here is React, so nothing is rewritten and
		// `configs/icons.ts` picks the link.
		define: {
			"import.meta.env.VITE_ANALYTICS_ENABLED": JSON.stringify(analytics.enabled),
			"import.meta.env.VITE_ANALYTICS_TAG": JSON.stringify(analytics.tag),
			"import.meta.env.VITE_PREVIEW_CHANNEL": JSON.stringify(preview.channel),
			"import.meta.env.VITE_INSPECTION_REVISION": JSON.stringify(
				env.VERCEL_GIT_COMMIT_SHA ?? "",
			),
			"import.meta.env.VITE_PREVIEW_REVISION": JSON.stringify(preview.revision),
			"import.meta.env.VITE_SITE_URL": JSON.stringify(siteUrl),
			"import.meta.env.VITE_TINTED_ICON_HREF": JSON.stringify(tinted ? tintedIconHref : ""),
		},
		plugins: [
			// Tailwind scans files independently of Fumadocs. Both need the same
			// allowlist before either generates CSS or MDX imports.
			{
				name: "visible-content",
				enforce: "pre",
				transform: {
					filter: {
						id: /\/src\/(?:features\/(?:blog|docs)\/source\.ts|styles\/app\.css)(?:\?|$)/,
					},
					order: "pre",
					handler(code, id) {
						if (id.includes("/src/styles/app.css")) {
							// Vite also passes the JavaScript wrapper for the ?url import.
							if (!code.includes('@import "tailwindcss"')) return;
							return `${code}\n${contentSources(docsFiles, blogFiles, visibility)}`;
						}
						const files = id.includes("/features/blog/") ? blogFiles : docsFiles;
						return collectionGlobs(code, files, visibility);
					},
				},
			},
			fumadocsMdx({ globalOptions: { mdxOptions: { rehypeCodeOptions: codeColors } } }),
			tanstackStart({
				// Automatic discovery skips routes with path parameters, such as the docs
				// catch-all, so `crawlLinks` follows the navigation to find them.
				prerender: {
					enabled: true,
					crawlLinks: true,
					// The crawler treats a link with a fragment or a query as a separate page. For
					// `/run`, where the query is the command, it would write the last command it
					// crawled into the static HTML.
					filter: (page) =>
						!page.path.includes("?") &&
						!page.path.includes("#") &&
						!packageEntryPaths.has(page.path.replace(/\/$/, "")),
				},
				// Nothing links to these, so the crawler does not find them.
				pages: [
					{ path: "/api/search" },
					{ path: "/rss.xml" },
					{ path: "/blog" },
					{ path: "/sitemap.xml" },
					{ path: "/robots.txt" },
					{ path: "/llms.txt" },
					...docsPagePaths.map((path) => ({ path })),
					{ path: "/index.md" },
					...docsPagePaths.map((path) => ({ path: `${path}.md` })),
					...editionPaths.flatMap((edition) => [
						{ path: `${edition}/llms.txt` },
						{ path: `${edition}/llms-full.txt` },
					]),
				],
			}),
			nitro({
				...output.nitro,
				vercel: {
					config: {
						version: 3,
						routes: markdownRoutes,
						// A static file with no extension is otherwise served as a binary download.
						overrides: {
							"api/search": { contentType: "application/json; charset=utf-8" },
						},
					},
				},
			}),
			react(),
			babel({ presets: [reactCompilerPreset()] }),
			tailwindcss(),
			envStyle({
				environment,
				// Without this the tint also covers the tile and the favicon is one flat square.
				// The seams share the tile's colour, so they stay dark too.
				excludeColors: [iconTileColor],
			}),
		],
	};
});
