import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterContextProvider,
} from "@tanstack/react-router";
import { RootProvider } from "fumadocs-ui/provider/tanstack";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("../src/configs/deployment.config", async (importOriginal) => ({
	...(await importOriginal<object>()),
	deploymentConfig: {
		previewChannel: "next",
		revision: "",
		stableUrl: "https://packall.vercel.app/",
	},
}));

import { NotFoundPage } from "../src/pages/not-found";

function renderAt(pathname: string) {
	const root = createRootRoute();
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({ getParentRoute: () => root, path: "docs/$" }),
			createRoute({ getParentRoute: () => root, path: "run" }),
		]),
		history: createMemoryHistory({ initialEntries: [pathname] }),
		isServer: true,
	});
	return renderToStaticMarkup(
		<RouterContextProvider router={router}>
			<RootProvider search={{ enabled: false }}>
				<NotFoundPage />
			</RootProvider>
		</RouterContextProvider>,
	);
}

it("gives a missing page the preview banner, the site navigation and ways out", () => {
	const html = renderAt("/nope");
	const main = /<main[\s\S]*<\/main>/.exec(html)?.[0];

	expect.soft(html).toContain("Next preview");
	expect.soft(html).toContain('aria-label="Main"');
	expect.soft(html).toMatch(/href="\/docs\/cli\/versions\/\d+\.\d+\.\d+\/reference\/cli"/);
	expect.soft(main).toContain("Not in this bundle</h1>");
	expect.soft(main).toContain("page not found");
	expect.soft(main).toContain("/nope");
	expect.soft(main).toContain('href="/"');
	expect.soft(main).toContain('href="/docs"');
	expect.soft(main).toContain('href="/run"');
});

it.each(["/docs/nope", "/run/nope"])("marks no link as the current page on %s", (pathname) => {
	expect(renderAt(pathname)).not.toContain("aria-current");
});
