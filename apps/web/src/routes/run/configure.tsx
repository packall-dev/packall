/**
 * `/run/configure` — choosing packages and flags.
 *
 * The packages and the composed command are not here. They are in the rail the
 * parent route pins, so the thing being configured and the command it produces
 * never leave the screen while a flag is being changed — which is the only
 * reason to have two views rather than one long page.
 *
 * Changing a flag is a navigation, because the command lives in the URL. It is
 * a navigation that must not scroll: `resetScroll: false` is set where the
 * search is written, in the parent.
 */

import { createFileRoute } from "@tanstack/react-router";

import { ConfigurePanel } from "@/features/runner";

export const Route = createFileRoute("/run/configure")({
	component: Configure,
});

/**
 * Only the flags. The artifacts that follow them on a narrow screen are the
 * rail's, mounted after the canvas in `layouts/runner` — one order, whichever
 * canvas is showing.
 */
function Configure() {
	return <ConfigurePanel />;
}
