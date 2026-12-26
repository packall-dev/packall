import { choices, examples, requestLimit } from "./scenario";
import type { Scenario } from "./scenario";

type PickProps<T extends string> = {
	label: string;
	options: readonly T[];
	value: T;
	onChange: (value: T) => void;
};

type EditorProps = {
	scenario: Scenario;
	onChange: (value: Scenario) => void;
};

function nextId(specs: Scenario["specs"]) {
	let id = 0;
	while (specs.some((item) => item.id === id)) id++;
	return id;
}

function Pick<T extends string>(props: PickProps<T>) {
	const { label, options, value, onChange } = props;

	return (
		<label className={"grid gap-1"}>
			{label}
			<select
				value={value}
				onChange={(event) => {
					const option = options.find((item) => item === event.target.value);
					if (option) onChange(option);
				}}
			>
				{options.map((option) => (
					<option key={option}>{option}</option>
				))}
			</select>
		</label>
	);
}

export function Editor(props: EditorProps) {
	const { scenario, onChange } = props;
	const { specs, approve } = scenario;

	function update(change: Partial<Scenario>) {
		onChange({ ...scenario, ...change });
	}

	return (
		<div className={"space-y-5 text-sm"}>
			<fieldset className={"flex flex-wrap gap-2"}>
				<legend className={"mb-2 font-semibold"}>Examples</legend>
				{Object.entries(examples).map(([name, example]) => (
					<button key={name} type={"button"} onClick={() => onChange(example)}>
						{name}
					</button>
				))}
			</fieldset>
			<div className={"grid gap-3 sm:grid-cols-3"}>
				<Pick
					label={"uv registration"}
					options={choices.registration}
					value={scenario.registration}
					onChange={(registration) => update({ registration })}
				/>
				<Pick
					label={"Default ecosystem"}
					options={choices.ecosystem}
					value={scenario.ecosystem}
					onChange={(ecosystem) => update({ ecosystem })}
				/>
				<Pick
					label={"Experimental policy"}
					options={choices.policy}
					value={scenario.policy}
					onChange={(policy) => update({ policy })}
				/>
			</div>
			<p className={"text-terminal-dim"}>
				Alongside adds uv. Replace puts uv under PyPI. Both does both. Engines keeps npm and
				PyPI alone. Duplicate registers PyPI twice.
			</p>
			<div className={"grid gap-6 md:grid-cols-2"}>
				<fieldset className={"space-y-2"}>
					<legend className={"mb-2 font-semibold"}>Ordered requests</legend>
					{specs.map((entry, index) => {
						const edit = (change: Partial<typeof entry>) =>
							update({
								specs: specs.map((item, i) =>
									i === index ? { ...item, ...change } : item,
								),
							});
						return (
							<div key={entry.id} className={"flex flex-wrap items-end gap-3"}>
								<Pick
									label={`Request ${index + 1}`}
									options={choices.spec}
									value={entry.spec}
									onChange={(spec) => edit({ spec })}
								/>
								<label>
									<input
										type={"checkbox"}
										aria-label={`Skip request ${index + 1} (${entry.spec})`}
										checked={entry.skipped}
										onChange={() => edit({ skipped: !entry.skipped })}
									/>{" "}
									Skip
								</label>
								<button
									type={"button"}
									aria-label={`Remove request ${index + 1}`}
									onClick={() =>
										update({ specs: specs.filter((_, i) => i !== index) })
									}
								>
									Remove
								</button>
							</div>
						);
					})}
					<button
						type={"button"}
						disabled={specs.length >= requestLimit}
						onClick={() =>
							update({
								specs: [
									...specs,
									{ id: nextId(specs), spec: "requests", skipped: false },
								],
							})
						}
					>
						+ Add request
					</button>
				</fieldset>
				<div className={"space-y-5"}>
					<fieldset className={"flex flex-wrap gap-3"}>
						<legend className={"mb-2 font-semibold"}>Approvals</legend>
						{choices.approvals.map((name) => (
							<label key={name}>
								<input
									type={"checkbox"}
									checked={approve.includes(name)}
									onChange={() =>
										update({
											approve: approve.includes(name)
												? approve.filter((item) => item !== name)
												: [...approve, name],
										})
									}
								/>{" "}
								{name}
							</label>
						))}
					</fieldset>
					<fieldset className={"grid gap-2"}>
						<legend className={"mb-2 font-semibold"}>Settings and inputs</legend>
						{(
							[
								["strict", "Reject unknown approvals"],
								["preview", "Request host preview and Python plan capability"],
								["peer", "Set npm peer to false"],
								["frozen", "Set uv frozen to true"],
								["file", "Include a file for the default ecosystem"],
							] as const
						).map(([key, label]) => (
							<label key={key}>
								<input
									type={"checkbox"}
									checked={scenario[key]}
									onChange={() => update({ [key]: !scenario[key] })}
								/>{" "}
								{label}
							</label>
						))}
					</fieldset>
				</div>
			</div>
		</div>
	);
}
