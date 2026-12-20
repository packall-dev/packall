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
import { codeColors } from "./src/configs/code-colors.config.ts";
import { previewDeployment } from "./src/configs/preview-deployment.ts";

/**
 * Where env.style writes the tinted favicon. Not exported by the package, so it
 * is restated here; it is also the URL its dev middleware answers on.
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

const editionPaths = readdirSync(docsDir, { withFileTypes: true })
	.filter(
		(entry) => entry.isDirectory() && existsSync(new URL(`${entry.name}/versions/`, docsDir)),
	)
	.flatMap((entry) =>
		readdirSync(new URL(`${entry.name}/versions/`, docsDir), { withFileTypes: true })
			// A retired package can leave an empty next directory after generation.
			.filter(
				(version) =>
					version.isDirectory() &&
					existsSync(
						new URL(`${entry.name}/versions/${version.name}/meta.json`, docsDir),
					),
			)
			.map((version) => `/docs/${entry.name}/versions/${version.name}`),
	);

/**
 * `/docs/<package>`, which redirects to the package's default edition. Prerendering follows the
 * redirect and saves the target's HTML and router state under this URL, which then fails to
 * hydrate. Left out, the server answers each request with the redirect itself.
 */
const packageEntryPaths = new Set(
	readdirSync(docsDir, { withFileTypes: true })
		.filter((entry) => {
			const meta = new URL(`${entry.name}/meta.json`, docsDir);
			return (
				entry.isDirectory() &&
				existsSync(meta) &&
				JSON.parse(readFileSync(meta, "utf8")).root === "package"
			);
		})
		.map((entry) => `/docs/${entry.name}`),
);

export default defineConfig((config) => {
	const { mode } = config;
	// `loadEnv` rather than `process.env`, because this file is type-checked
	// without the Node globals — see `types` in tsconfig.json. The empty prefix is
	// what makes it return the unprefixed Vercel variables; nothing read here
	// reaches the client except through the `define` below. `"."` is the env-file
	// directory, and getting it wrong would only cost `.env` support: the
	// variables that decide a deployment come from the process either way.
	const env = loadEnv(mode, ".", "");

	// env.style's own precedence, with `mode` where its Vite default reads
	// `command`. Decided here rather than left to the plugin because the answer is
	// needed twice, and handed back to it as `environment` — the one input that
	// outranks its detection — so there is one decision instead of two lists to
	// keep in step. **`command` is the wrong signal**: a `vite build` resolves this
	// config a second time with `command: "serve"` for the prerender, which tinted
	// a production build. See notes/traps.md.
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

	// The origin the link-preview tags are absolute against; no scraper resolves a
	// relative `og:image`. Read from the unprefixed Vercel variables because the
	// `VITE_`-prefixed copies exist only under the Vite framework preset, and this
	// is a TanStack Start app — `VITE_VERCEL_PROJECT_PRODUCTION_URL` was
	// `undefined`, which is why the cards had no picture. A preview deployment
	// names itself, so its own images are what gets fetched.
	const host =
		environment === "production"
			? env.VERCEL_PROJECT_PRODUCTION_URL
			: (env.VERCEL_BRANCH_URL ?? env.VERCEL_PROJECT_PRODUCTION_URL);

	const siteUrl = host ? `https://${host}` : "";

	// The branch name, despite the `COMMIT` in the variable's: every deployment
	// of one branch gets the same tag. The SHA is `VERCEL_GIT_COMMIT_SHA`.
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
		// env.style tints the favicon for every environment that is not production
		// and then rewrites the `<link rel="icon">` in `index.html` to point at it.
		// There is no `index.html` here — the head is React, in `routes/__root.tsx`
		// — so that rewrite never runs and the link has to be chosen on this side.
		// `configs/icons.config.ts` is what reads this.
		define: {
			"import.meta.env.VITE_ANALYTICS_ENABLED": JSON.stringify(analytics.enabled),
			"import.meta.env.VITE_ANALYTICS_TAG": JSON.stringify(analytics.tag),
			"import.meta.env.VITE_PREVIEW_CHANNEL": JSON.stringify(preview.channel),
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
				// Static output, because the docs are documents. Automatic discovery
				// skips routes with path parameters, which is what the docs catch-all
				// is — so `crawlLinks` follows the navigation to find them instead.
				prerender: {
					enabled: true,
					crawlLinks: true,
					// A fragment or a query names a place on a page, not a page. The
					// crawler reads each as one to render, and for `/run` — where the
					// query *is* the command — rendering them wrote whichever came
					// last into the static HTML, so a visitor arriving with no query
					// was served somebody else's command until hydration corrected it.
					filter: (page) =>
						!page.path.includes("?") &&
						!page.path.includes("#") &&
						!packageEntryPaths.has(page.path.replace(/\/$/, "")),
				},
				// The search index and the discovery files, which nothing links to and
				// the crawler therefore never finds. Named here so each becomes a file
				// like every page does.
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
				// Without this the tint lands on the tile as well as the crate, and
				// a favicon that is one flat rounded square of colour has stopped
				// being the same mark. Excluding the tile leaves the seams dark too,
				// since they are drawn in the same hex — see `public/favicon.svg`.
				excludeColors: [iconTileColor],
			}),
		],
	};
});
