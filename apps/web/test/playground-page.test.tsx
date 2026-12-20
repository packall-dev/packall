// @vitest-environment happy-dom
import { createRoot } from "react-dom/client";
import { expect, it, vi, onTestFinished } from "vitest";

import { Playground } from "../src/features/playground";
import { current, previous } from "../src/features/playground/catalog";
import { encode, examples } from "../src/features/playground/scenario";

await Promise.all([current.load(), previous.load()]);
it("requires an explicit switch after a redeploy changes the comparison revision", async () => {
	const scenario = examples["Compare frozen mode"];
	const hash = encode({
		format: 1,
		build: current.id,
		compare: previous.id.replace(previous.revision, "0123456789abcdef0123456789abcdef01234567"),
		scenario,
	});
	window.location.hash = hash;
	const page = document.createElement("div");
	const root = createRoot(page);
	const load = vi.spyOn(current, "load");
	onTestFinished(() => {
		root.unmount();
		vi.restoreAllMocks();
		window.location.hash = "";
	});
	root.render(<Playground />);
	await vi.waitFor(() => expect(page.textContent).toContain("exact build is unavailable"));
	expect(load).not.toHaveBeenCalled();
	page.querySelector("button")?.click();
	await vi.waitFor(() => expect(page.textContent).toContain("No static refusal"), {
		timeout: 3000,
	});
	expect(window.location.hash).toBe("#" + hash);
	window.location.hash = encode({ format: 1, build: current.id, compare: previous.id, scenario });
	await vi.waitFor(() =>
		expect(page.textContent).toContain("Unsupported option on pypi: frozen"),
	);
	expect(page.textContent).toContain("No static refusal");
	expect(page.textContent).toContain("Whole request blocked");
	expect(page.textContent).toContain("pypi:native");
});
