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
			{/*
			 * `overflow-x-auto` is load-bearing. A `pre` is as wide as its widest
			 * line, and the reproduce-this line of a `--file` run is long enough to
			 * give the whole page a horizontal scrollbar without it.
			 */}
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
