import type { Run } from "./runs";

type Props = {
	run: Run;
	/** Tells this run apart from another beside it. */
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
			{/* Without `overflow-x-auto`, the long reproduce-this line gives the whole page a
			    horizontal scrollbar. */}
			<pre
				className={
					"overflow-x-auto rounded border border-terminal-line bg-terminal-screen p-4 text-sm/relaxed text-terminal-ink"
				}
			>
				<code>
					{/* `select-none` keeps the prompt out of a copied command. */}
					<span className={"text-terminal-accent select-none"}>{"$ "}</span>
					{run.command}
					{"\n"}
					{run.output}
				</code>
			</pre>
		</figure>
	);
}
