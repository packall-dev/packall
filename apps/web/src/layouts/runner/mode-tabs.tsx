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
			{/* Two links written out, because `Link` infers its destination from a literal, and
			    a `to` passed through a prop widens to a union.

			    Each passes `search`, because the command is in it and switching canvas must
			    keep the command. */}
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
