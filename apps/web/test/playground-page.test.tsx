// @vitest-environment happy-dom
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { RootProvider } from "fumadocs-ui/provider/tanstack";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";

import { current, previous } from "../src/features/playground/catalog";
import { choices, encode, examples, restore } from "../src/features/playground/scenario";
import { Route as marketing } from "../src/routes/_marketing";
import { Route as playground } from "../src/routes/_marketing/playground";

vi.hoisted(() =>
	vi.stubEnv("VITE_INSPECTION_REVISION", "abcdef0123456789abcdef0123456789abcdef01"),
);

async function renderAt(hash: string) {
	window.location.hash = hash;
	const root = createRootRoute();
	const layout = createRoute({
		getParentRoute: () => root,
		id: "marketing",
		component: marketing.options.component,
	});
	const route = createRoute({
		getParentRoute: () => layout,
		path: "playground",
		component: playground.options.component,
	});
	const router = createRouter({
		history: createMemoryHistory({ initialEntries: ["/playground#" + hash] }),
		routeTree: root.addChildren([layout.addChildren([route])]),
	});
	const page = document.createElement("div");
	document.body.append(page);
	const view = createRoot(page);
	onTestFinished(() => {
		view.unmount();
		page.remove();
		vi.restoreAllMocks();
		window.location.hash = "";
	});
	await router.load();
	view.render(
		<RootProvider search={{ enabled: false }}>
			<RouterProvider router={router} />
		</RootProvider>,
	);
	return page;
}

function reports(page: HTMLElement) {
	return Array.from(page.querySelectorAll("main h3"), (heading) => heading.textContent);
}

function skip(page: HTMLElement) {
	const link = page.querySelector<HTMLAnchorElement>('a[href="#content"]');
	if (!link) throw new Error("Missing skip link");
	link.focus();
	link.click();
}

await Promise.all([current.load(), previous.load()]);

it("requires an explicit switch after a redeploy changes the comparison revision", async () => {
	const scenario = examples["Compare frozen mode"];
	const hash = encode({
		format: 1,
		build: current.id,
		compare: previous.id.replace(previous.revision, "0123456789abcdef0123456789abcdef01234567"),
		scenario,
	});
	const load = vi.spyOn(current, "load");
	const page = await renderAt(hash);
	await vi.waitFor(() => expect(page.textContent).toContain("exact build is unavailable"));
	skip(page);
	expect(document.activeElement).toBe(page.querySelector("main"));
	expect(window.location.hash).toBe("#" + hash);
	expect(page.textContent).toContain("exact build is unavailable");
	expect(load).not.toHaveBeenCalled();
	const recover = page.querySelector<HTMLButtonElement>("main button");
	expect(recover?.textContent).toBe("Compare these inputs with example uv 2.0.0 and 1.0.0");
	recover?.click();
	await vi.waitFor(
		() => expect(reports(page)).toEqual(["Example uv 2.0.0", "Example uv 1.0.0"]),
		{
			timeout: 3000,
		},
	);
	expect(page.querySelector("select")?.value).toBe(current.id);
	expect(page.querySelector<HTMLInputElement>('main input[type="checkbox"]')?.checked).toBe(true);
	expect(window.location.hash).toBe("#" + hash);
	window.location.hash = encode({ format: 1, build: current.id, compare: previous.id, scenario });
	await vi.waitFor(() =>
		expect(page.textContent).toContain("Unsupported option on pypi: frozen"),
	);
	expect(page.textContent).toContain("No static refusal");
	expect(page.textContent).toContain("Whole request blocked");
	expect(page.textContent).toContain("pypi:native");
});

it.each([
	{
		link: "a stale build",
		build: previous.id.replace(previous.revision, "0123456789abcdef0123456789abcdef01234567"),
		compare: null,
	},
	{ link: "an empty comparison", build: current.id, compare: "" },
])("opens one named example from $link", async ({ build, compare }) => {
	const hash = encode({
		format: 1,
		build,
		compare,
		scenario: examples["Compare frozen mode"],
	});
	const page = await renderAt(hash);
	await vi.waitFor(() => expect(page.textContent).toContain("exact build is unavailable"));
	const recover = page.querySelector<HTMLButtonElement>("main button");
	expect(recover?.textContent).toBe("Open these inputs with example uv 2.0.0");
	recover?.click();
	await vi.waitFor(() => expect(reports(page)).toEqual(["Example uv 2.0.0"]));
	expect(page.querySelector("select")?.value).toBe(current.id);
	expect(page.querySelector<HTMLInputElement>('main input[type="checkbox"]')?.checked).toBe(
		false,
	);
	expect(window.location.hash).toBe("#" + hash);
});

it("names the missing registration behind each refusal", async () => {
	const scenario = {
		...examples["Skipped input"],
		ecosystem: "uv",
		file: true,
		frozen: true,
	} as const;
	const page = await renderAt(encode({ format: 1, build: current.id, compare: null, scenario }));
	await vi.waitFor(() => expect(reports(page)).toHaveLength(1));
	for (const action of ["set the default ecosystem", "route the file", "set frozen"]) {
		expect.soft(page.textContent).toContain(`Cannot ${action} because uv is not registered`);
	}
});

it("says how to recover from an empty request", async () => {
	const scenario = { ...examples["Mixed requests"], specs: [] };
	const page = await renderAt(encode({ format: 1, build: current.id, compare: null, scenario }));
	await vi.waitFor(() => expect(reports(page)).toHaveLength(1));
	expect(page.textContent).toContain("Refusal · Add a request or include a file");
});

it("keeps edits and the pinned comparison when skipping navigation", async () => {
	const scenario = examples["Compare frozen mode"];
	const hash = encode({ format: 1, build: current.id, compare: previous.id, scenario });
	const page = await renderAt(hash);
	await vi.waitFor(() => expect(page.textContent).toContain("No static refusal"));
	const approval = page.querySelector<HTMLInputElement>("main fieldset input:checked");
	if (!approval) throw new Error("Missing approval");
	approval.click();
	await vi.waitFor(() => expect(page.textContent).not.toContain("No static refusal"));
	skip(page);
	expect(document.activeElement).toBe(page.querySelector("main"));
	expect(window.location.hash).toBe("#" + hash);
	expect(approval.checked).toBe(false);
	expect(page.textContent).toContain("Unsupported option on pypi: frozen");
	expect(page.textContent).not.toContain("No static refusal");
});

it("rejects repeated approvals and can pin every distinct approval", async () => {
	const scenario = examples["Mixed requests"];
	const selection = { format: 1, build: current.id, compare: null, scenario } as const;
	const duplicate = { ...selection, scenario: { ...scenario, approve: Array(8).fill("py") } };
	const page = await renderAt(encodeURIComponent(JSON.stringify(duplicate)));
	await vi.waitFor(() => expect(page.textContent).toContain("invalid data"));
	expect(page.querySelector("main a")).toBeNull();
	window.location.hash = encode(selection);
	await vi.waitFor(() => expect(page.querySelector("main a")).toBeTruthy());
	expect(
		Array.from(page.querySelectorAll('main input[aria-label^="Skip request"]'), (input) =>
			input.getAttribute("aria-label"),
		),
	).toEqual(scenario.specs.map(({ spec }, index) => `Skip request ${index + 1} (${spec})`));
	for (const label of page.querySelectorAll("main fieldset label")) {
		if (choices.approvals.some((name) => name === label.textContent.trim()))
			label.querySelector("input")?.click();
	}
	await vi.waitFor(() => {
		const link = page.querySelector<HTMLAnchorElement>("main a");
		expect(restore(link?.hash.slice(1) ?? "")?.scenario.approve).toEqual(choices.approvals);
	});
});
