import { createFileRoute } from "@tanstack/react-router";

import { ConfigurePanel } from "@/features/runner";

export const Route = createFileRoute("/run/configure")({
	component: Configure,
	staticData: { sitemap: false },
});

/** Only the flags. `layouts/runner` mounts the artifacts that follow them on a narrow screen. */
function Configure() {
	return <ConfigurePanel />;
}
