/**
 * Inline code, in the terminal's own font rather than the prose's.
 *
 * No size of its own: an inline literal inherits whatever step its paragraph is
 * on, and a step is by definition on the scale.
 */

import type { PropsWithChildren } from "react";

export function Code(props: PropsWithChildren) {
	const { children } = props;

	return (
		<code className={"rounded bg-terminal-screen px-1 py-0.5 font-mono text-terminal-ink"}>
			{children}
		</code>
	);
}
