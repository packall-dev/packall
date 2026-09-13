import type { PropsWithChildren } from "react";

export function Code(props: PropsWithChildren) {
	const { children } = props;

	// No size of its own: inline code takes the step of the paragraph it is in.
	return (
		<code className={"rounded bg-terminal-screen px-1 py-0.5 font-mono text-terminal-ink"}>
			{children}
		</code>
	);
}
