/**
 * A recorded run, shown as the terminal showed it.
 *
 * Deliberately not a terminal. `/run` is the live one, and putting a second
 * live one here would cost the landing page `just-bash`'s 1.2 MB on the page
 * most likely to be somebody's first — and would take the page over, since a
 * working shell is the only thing anybody looks at once it is on screen. This
 * is text, at no cost, making the argument that the shell then proves.
 *
 * It borrows the runner's screen rather than the page's surface for the same
 * reason the runner does: pointed at the background it sits on, a monospaced
 * block reads as a code sample — something written *about* the tool — and the
 * one thing these have to communicate is that they are output, not prose.
 *
 * `overflow-x-auto` is load-bearing rather than defensive. The reproduce-this
 * line at the foot of a `--file` run is long, and a `pre` is as wide as its
 * widest line: without somewhere for that width to go it reaches the document
 * and gives the whole page a horizontal scrollbar. The same failure is recorded
 * against `/run`'s `main`, from a different direction.
 */

import type { Run } from "./runs";

type Props = {
	run: Run;
	/** What this run is showing, when it sits beside another one. */
	caption?: string | undefined;
};

export function Transcript(props: Props) {
	const { run, caption } = props;

	return (
		<figure className={"min-w-0"}>
			{caption === undefined ? null : (
				<figcaption className={"mb-2 font-mono text-xs text-terminal-dim"}>
					{caption}
				</figcaption>
			)}
			<pre
				className={
					"overflow-x-auto rounded border border-terminal-line bg-terminal-screen p-4 text-sm/relaxed text-terminal-ink"
				}
			>
				<code>
					{/*
					 * `select-none` so that dragging across the block and
					 * copying it gives back the command rather than the
					 * command with a shell prompt welded to the front of it.
					 * The prompt is punctuation here: it says "this line was
					 * typed and the rest was printed", which is the only
					 * structure this block has.
					 */}
					<span className={"text-terminal-accent select-none"}>{"$ "}</span>
					{run.command}
					{"\n"}
					{run.output}
				</code>
			</pre>
		</figure>
	);
}
