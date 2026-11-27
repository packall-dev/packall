import { createFileRoute } from "@tanstack/react-router";

import { ConfigurePanel } from "@/features/runner";

export const Route = createFileRoute("/run/configure")({
	component: Configure,
	// The same runner as `/run`, which is its canonical URL.
	staticData: { sitemap: false },
});

/**
 * Only the flags. The artifacts that follow them on a narrow screen are the
 * rail's, mounted after the canvas in `layouts/runner` — one order, whichever
 * canvas is showing.
 */
function Configure() {
	return <ConfigurePanel />;
}
