import { useState, useSyncExternalStore } from "react";

import { catalog, current, previous, select } from "./catalog";
import { Editor } from "./editor";
import { Report } from "./report";
import { encode, examples, restore } from "./scenario";
import type { Selection } from "./scenario";

type WorkspaceProps = { hash: string };

function subscribe(listener: () => void) {
	window.addEventListener("hashchange", listener);
	return () => window.removeEventListener("hashchange", listener);
}

export function Playground() {
	const hash = useSyncExternalStore(
		subscribe,
		() => (window.location.hash === "#content" ? "" : window.location.hash.slice(1)),
		() => null,
	);
	if (hash === null) return null;

	return <Workspace key={hash} hash={hash} />;
}

function Workspace(props: WorkspaceProps) {
	const { hash } = props;

	const initial: Selection = {
		format: 1,
		build: current.id,
		compare: null,
		scenario: examples["Mixed requests"],
	};
	const [selection, setSelection] = useState(() => (hash ? restore(hash) : initial));

	if (!selection)
		return (
			<div role={"alert"}>
				This link has an incompatible format, unfamiliar fields or invalid data. The
				original link stays intact.{" "}
				<button type={"button"} onClick={() => setSelection(initial)}>
					Start a new format 1 example
				</button>
			</div>
		);

	const builds = select(selection);
	if (typeof builds === "string") {
		const compare = selection.compare ? previous.id : null;
		return (
			<div role={"alert"}>
				{builds}{" "}
				<button
					type={"button"}
					onClick={() =>
						setSelection({ ...initial, compare, scenario: selection.scenario })
					}
				>
					{compare
						? `Compare these inputs with example uv ${current.uv} and ${previous.uv}`
						: `Open these inputs with example uv ${current.uv}`}
				</button>
			</div>
		);
	}

	const { scenario, build, compare } = selection;
	const other = build === current.id ? previous.id : current.id;

	return (
		<div
			className={
				"mt-8 space-y-6 [&_button]:cursor-pointer [&_button]:rounded-md [&_button]:border [&_button]:border-terminal-line [&_button]:px-3 [&_button]:py-1.5 [&_button:hover]:underline [&_select]:rounded-md [&_select]:border [&_select]:border-terminal-line [&_select]:p-2"
			}
		>
			<section className={"space-y-3 rounded-xl border border-terminal-line p-5 text-sm"}>
				<div className={"flex flex-wrap items-center gap-4"}>
					<label>
						Inspection build{" "}
						<select
							value={build}
							onChange={(event) =>
								setSelection({
									...selection,
									build: event.target.value,
									compare: compare ? build : null,
								})
							}
						>
							{catalog.map((entry) => (
								<option key={entry.id} value={entry.id}>
									next · example uv {entry.uv}
								</option>
							))}
						</select>
					</label>
					<label>
						<input
							type={"checkbox"}
							checked={compare !== null}
							onChange={() =>
								setSelection({ ...selection, compare: compare ? null : other })
							}
						/>{" "}
						Compare both builds
					</label>
					{current.revision !== "local" && (
						<a className={"underline"} href={`/playground#${encode(selection)}`}>
							Pinned link to this proposal
						</a>
					)}
				</div>
				<p className={"wrap-anywhere text-terminal-dim"}>
					next · moving preview · {current.revision} · format {current.format}
				</p>
				<p>
					Host {current.editions.host} · Plugin SDK {current.editions.plugin} · npm{" "}
					{current.editions.npm} · PyPI {current.editions.pypi}
				</p>
				<p>
					Both builds use the same host. The example uv 2 descriptor adds an experimental
					frozen setting. The PyPI plan gate, the host preview and the py: and js:
					prefixes are examples too. The packall command accepts only npm: and pypi:.
				</p>
			</section>
			<Editor
				scenario={scenario}
				onChange={(updated) => setSelection({ ...selection, scenario: updated })}
			/>
			<h2 className={"text-2xl font-semibold"}>Proposed routing and policy</h2>
			<p>
				File contents, dynamic validation and dependency resolution remain unknown. No
				plugin runs and no artifacts are created.
			</p>
			<div
				aria-live={"polite"}
				className={compare ? "grid gap-4 md:grid-cols-2" : "grid gap-4"}
			>
				{builds.map((entry) => (
					<Report key={entry.id} build={entry} scenario={scenario} />
				))}
			</div>
		</div>
	);
}
