/**
 * The two views, at the head of the canvas they switch.
 *
 * Links rather than a toggle, and the active one comes from the route rather
 * than from local state — so back and forward stay truthful, and a shared URL
 * opens on the view it names. They sit above the canvas rather than in the rail
 * because what they change is the canvas; the rail is the same in both.
 */

import { Link } from "@tanstack/react-router";

import type { RunnerMode } from "./mode";

type Props = {
	mode: RunnerMode;
};

export function ModeTabs(props: Props) {
	const { mode } = props;

	return (
		<nav
			aria-label={"Runner views"}
			className={
				"flex shrink-0 items-center gap-4 border-b border-terminal-line px-4 py-3 lg:px-6"
			}
		>
			{/*
			 * Two links written out rather than one component taking a `to`.
			 * `Link` is typed against the generated route tree and infers its
			 * destination from a *literal*, so a `to` passed through a prop
			 * widens to a union and stops resolving.
			 *
			 * `search` on both, and it is the difference between a tab and a
			 * reset. These switch which canvas is showing and nothing else, but
			 * the command is in the search — so a link without it walks to the
			 * other view having thrown away what the view was for.
			 */}
			<Link
				search
				aria-current={mode === "run" ? "page" : undefined}
				className={tabClass(mode === "run")}
				to={"/run"}
			>
				<span aria-hidden className={"text-terminal-accent"}>
					{">_"}
				</span>
				Run
			</Link>
			<Link
				search
				aria-current={mode === "configure" ? "page" : undefined}
				className={tabClass(mode === "configure")}
				to={"/run/configure"}
			>
				<span aria-hidden className={"text-terminal-accent"}>
					::
				</span>
				Configure
			</Link>
		</nav>
	);
}

const tabClass = (isCurrent: boolean): string =>
	`flex items-center gap-2 font-mono text-xs tracking-widest uppercase transition-all duration-700 ease-fluid focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none ${
		isCurrent ? "text-terminal-ink" : "text-terminal-dim hover:text-terminal-ink"
	}`;
