// @vitest-environment happy-dom
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	notFound,
	RouterProvider,
} from "@tanstack/react-router";
import { RootProvider } from "fumadocs-ui/provider/tanstack";
import { createRoot } from "react-dom/client";
import { expect, it, vi, onTestFinished } from "vitest";

import { NotFoundPage } from "../src/pages/not-found";
import { Route as marketing } from "../src/routes/_marketing";
import { Route as post } from "../src/routes/_marketing/blog.$slug";

vi.mock("../src/features/blog", () => ({}));
vi.mock("../src/features/docs", () => ({}));

async function renderAt(pathname: string) {
	const root = createRootRoute({ notFoundComponent: NotFoundPage });
	const layout = createRoute({
		getParentRoute: () => root,
		id: "marketing",
		component: marketing.options.component,
	});
	const router = createRouter({
		history: createMemoryHistory({ initialEntries: [pathname] }),
		routeTree: root.addChildren([
			layout.addChildren([
				createRoute({ getParentRoute: () => layout, path: "/", component: () => null }),
				createRoute({
					getParentRoute: () => layout,
					path: "blog",
					component: () => <main>Blog index</main>,
				}),
				createRoute({
					getParentRoute: () => layout,
					path: "blog/$slug",
					notFoundComponent: post.options.notFoundComponent,
					loader: () => {
						throw notFound();
					},
				}),
			]),
		]),
	});
	const container = document.createElement("div");
	document.body.append(container);
	const view = createRoot(container);
	onTestFinished(() => {
		view.unmount();
		container.remove();
	});
	await router.load();
	view.render(
		<RootProvider search={{ enabled: false }}>
			<RouterProvider router={router} />
		</RootProvider>,
	);
	await vi.waitFor(() => expect(container.querySelector("#nav-overlay")).toBeTruthy());
	return container;
}

it("closes the menu and restores scrolling when Blog keeps the marketing layout mounted", async () => {
	const page = await renderAt("/");
	const button = page.querySelector<HTMLButtonElement>('[aria-controls="nav-overlay"]');
	const overflow = document.body.style.overflow;
	button?.click();
	await vi.waitFor(() => expect(document.body.style.overflow).toBe("hidden"));
	page.querySelector<HTMLAnchorElement>('#nav-overlay a[href="/blog"]')?.click();
	await vi.waitFor(() => {
		expect(page.querySelector("main")?.textContent).toBe("Blog index");
		expect(button?.getAttribute("aria-expanded")).toBe("false");
		expect(document.body.style.overflow).toBe(overflow);
	});
});

it("renders one marketing layout for a missing blog post", async () => {
	const page = await renderAt("/blog/missing");
	expect(page.textContent).toContain("Not in this bundle");
	expect(page.querySelectorAll("#nav-overlay")).toHaveLength(1);
	expect(page.querySelectorAll('nav[aria-label="Main"]')).toHaveLength(1);
});
