import tailwindcss from "@tailwindcss/vite";
import babel from "@rolldown/plugin-babel";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { fumadocsMdx } from "fumadocs-mdx/vite";
import { defineConfig } from "vite";
import { nitro } from 'nitro/vite';

export default defineConfig({
	// Vite 8 resolves `paths` from tsconfig.json natively, so `@/…` is declared
	// once there rather than kept in step across two config files.
	resolve: {
		tsconfigPaths: true,
	},
	plugins: [
		fumadocsMdx(),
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
				filter: (page) => !page.path.includes("?") && !page.path.includes("#"),
			},
			// The search index, which nothing links to and the crawler therefore
			// never finds. Named here so it becomes a file like every page does.
			pages: [{ path: "/api/search" }],
		}),
        nitro(),
		react(),
		babel({ presets: [reactCompilerPreset()] }),
		tailwindcss(),
	],
});
