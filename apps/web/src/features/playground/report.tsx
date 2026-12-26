import { useEffect, useState } from "react";

import type { Host } from "@packall/host";
import type { Build } from "./catalog";
import type { Scenario } from "./scenario";

type Props = {
	build: Build;
	scenario: Scenario;
};

type Inspector = Awaited<ReturnType<Build["load"]>>;

function list(values: readonly string[]) {
	return values.join(", ") || "None";
}

function unregistered(source: string, ecosystem: string) {
	if (source === "options") return "Cannot set frozen because uv is not registered";

	const action = source === "inputs" ? "route the file" : "set the default ecosystem";
	return `Cannot ${action} because ${ecosystem} is not registered`;
}

function reason(diagnostic: Host.Inspection["diagnostics"][number], scenario: Scenario) {
	if ("feature" in diagnostic) return `${diagnostic.feature} needs approval`;
	if (diagnostic.code === "unknown_experimental")
		return `Unknown approval ${scenario.approve[diagnostic.index]}`;
	if (diagnostic.code === "unknown_setting")
		return `Unsupported option on ${diagnostic.registration}: ${diagnostic.registration === "npm" ? "peer" : "frozen"}`;
	if (diagnostic.code === "unknown_registration")
		return unregistered(diagnostic.source, scenario.ecosystem);
	if (diagnostic.code === "input_invalid" && diagnostic.index === undefined)
		return "Add a request or include a file";
	return [
		diagnostic.code.replaceAll("_", " "),
		diagnostic.registration,
		diagnostic.source,
		diagnostic.index === undefined ? "" : `#${diagnostic.index + 1}`,
	].join(" ");
}

export function Report(props: Props) {
	const { build, scenario } = props;

	const [inspector, setInspector] = useState<Inspector | null>();

	useEffect(() => {
		let active = true;
		void build.load().then(
			(module) => {
				if (active) setInspector(module);
				return module;
			},
			() => {
				if (active) setInspector(null);
			},
		);
		return () => {
			active = false;
		};
	}, [build]);

	if (inspector === undefined) return <p>Loading inspection build…</p>;
	if (inspector === null)
		return <p role={"alert"}>Could not load this build. Reload to retry.</p>;

	const result = inspector.propose(scenario);
	if (typeof result === "string")
		return <p role={"alert"}>Proposed registration refused · {result}</p>;

	return (
		<section
			className={
				"min-w-0 space-y-4 rounded-xl border border-terminal-line p-5 text-sm wrap-anywhere"
			}
		>
			<h3 className={"text-lg font-semibold"}>Example uv {build.uv}</h3>
			<p className={"font-semibold"}>
				Proposed outcome · {result.blocked ? "Whole request blocked" : "No static refusal"}
			</p>
			<div>
				<p>Required · {list(result.required)}</p>
				<p>Approved · {list(result.approved)}</p>
			</div>
			{result.diagnostics.map((diagnostic) => (
				<p key={JSON.stringify(diagnostic)} className={"border-l-2 pl-3"}>
					{diagnostic.severity === "error" ? "Refusal" : "Warning"} ·{" "}
					{reason(diagnostic, scenario)}
				</p>
			))}
			<h4 className={"font-semibold"}>
				Requests · default {result.default ?? "unavailable"}
			</h4>
			<ol className={"space-y-1 font-mono text-xs"}>
				{result.routes.map((route) => (
					<li key={route.id}>
						#{route.id + 1} {route.raw} → {route.registration}{" "}
						{route.skipped ? "(skipped)" : ""}
					</li>
				))}
			</ol>
			{result.groups.map((group) => (
				<div
					key={group.registration}
					className={"space-y-1 border-t border-terminal-line pt-3"}
				>
					<h4 className={"font-semibold"}>
						{group.registration} → {group.metadata.id} {group.metadata.version} ·{" "}
						{group.metadata.kind}
						{group.experimental ? " · experimental" : ""}
					</h4>
					<p>
						Inputs ·{" "}
						{list([
							...group.requestIds.map((id) => `#${id + 1}`),
							...(group.file ? ["file"] : []),
						])}
					</p>
					<p>Supplied options · {list(group.supplied)}</p>
					<p>Pending · {list(group.pending)}</p>
					<details>
						<summary className={"cursor-pointer underline"}>
							Option metadata ({group.metadata.options.length})
						</summary>
						{group.metadata.options.map((option) => (
							<p key={option.name} className={"mt-2 text-terminal-dim"}>
								<strong>{option.option}</strong> · {option.hint.type}
								{option.secret
									? " · private"
									: option.default === undefined
										? ""
										: ` · default ${JSON.stringify(option.default)}`}
								<br />
								{option.description}
							</p>
						))}
					</details>
				</div>
			))}
		</section>
	);
}
