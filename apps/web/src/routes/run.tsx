/**
 * The builder.
 *
 * Controls on one side, the command they compose in the middle, the real thing
 * running underneath. There is no translation step anywhere in that chain: the
 * controls come from the CLI's own flag descriptors, the command is what those
 * values mean, and running it hands that exact argv to the same parser `bin.js`
 * uses.
 */
import { createFileRoute, Link } from "@tanstack/react-router";

import { useMemo } from "react";

import { appConfig } from "@/configs/app.config";
import { Builder, fromSearch, toSearch, validateSearch } from "@/features/runner";

export const Route = createFileRoute("/run")({
	component: Run,
	// Whatever somebody put in a URL, read as a command and written back out —
	// so the search this page sees is only ever parameters its own flags accept.
	validateSearch,
});

function Run() {
	const search = Route.useSearch();
	const navigate = Route.useNavigate();

	// Read once, into the state the builder opens with. Afterwards the traffic
	// runs the other way: the builder owns the command and the URL follows it,
	// which is why this is not a dependency of anything that renders.
	const initial = useMemo(() => fromSearch(search), [search]);

	// `w-full` below is load-bearing, and the reason is one line of the flexbox
	// spec: an item with an `auto` cross-axis margin does not stretch. The body
	// is a column flex container and `mx-auto` is exactly that margin, so this
	// was sized to fit its *content* — which meant a long enough command widened
	// the page itself and gave the whole document a horizontal scrollbar. A
	// definite width takes the question away, and `max-w-5xl` still caps it
	// where it was meant to be capped.
	return (
		<main className={"mx-auto w-full max-w-5xl px-6 py-12"}>
			<h1 className={"text-lg"}>
				{/*
				 * The tool's name is the way home, which is where anybody who
				 * has seen a heading in a top-left corner will look for it.
				 * `Link` rather than an anchor so the router handles it and the
				 * page does not reload — which here would also throw away the
				 * shell's filesystem.
				 */}
				<Link className={"text-terminal-accent hover:underline"} to={"/"}>
					{appConfig.name}
				</Link>{" "}
				— in your browser
			</h1>
			<p className={"mt-2 max-w-2xl text-sm text-terminal-dim"}>
				Compose a command, run it here, or copy it and run it where it matters. Nothing is
				installed, and no file you attach ever leaves this tab.
			</p>

			<div className={"mt-8"}>
				{/*
				 * The URL is where the command lives: a refresh keeps it, and
				 * sharing is copying the address bar.
				 *
				 * `resetScroll: false` is what makes that invisible, and it is
				 * not a preference. A router treats a changed search as a
				 * navigation and a navigation as an arrival, so it scrolls to
				 * the top — which meant that clicking `--layout single`, three
				 * quarters of the way down twenty-eight flags, threw the page
				 * back to the heading. The command did not move; only its
				 * address did.
				 */}
				<Builder
					initial={initial}
					onChange={(state) => {
						void navigate({ search: toSearch(state), resetScroll: false });
					}}
				/>
			</div>
		</main>
	);
}
