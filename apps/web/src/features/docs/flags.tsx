import { bundleCommandInput, flagDescriptors as flags } from "@packall/cli";
import type { FlagDescriptor, FlagType } from "@packall/host/cli";
import { formatAlias } from "@packall/host/cli";
import type { Setting } from "@packall/plugin";

type FlagsProps = {
	readonly group: Setting.Group;
};

/** Every flag of one core group, in the order `--help` lists them. */
export function Flags(props: FlagsProps) {
	const { group } = props;

	return (
		<List
			flags={flags.filter((flag) => flag.group === group && flag.ecosystem === undefined)}
		/>
	);
}

/**
 * Every plugin's flags, under the plugin and then under each of its groups,
 * as the runner's Configure view lists them.
 */
export function PluginFlags() {
	return bundleCommandInput.ecosystems.map((entry) => {
		const owned = flags.filter((flag) => flag.ecosystem === entry.id);
		const groups = [...new Set(owned.map((flag) => flag.group))];

		return (
			<section key={entry.id} className={"not-prose my-8"}>
				<h3 className={"text-lg font-semibold"} id={`plugin-flags-${entry.id}`}>
					{entry.help.name}
				</h3>
				{groups.map((group) => (
					<div key={group} className={"mt-4"}>
						<h4
							className={
								"font-mono text-xs tracking-widest text-fd-muted-foreground uppercase"
							}
						>
							{group}
						</h4>
						<List flags={owned.filter((flag) => flag.group === group)} />
					</div>
				))}
			</section>
		);
	});
}

type ListProps = {
	readonly flags: ReadonlyArray<FlagDescriptor>;
};

function List(props: ListProps) {
	const { flags: listed } = props;

	return (
		<div className={"not-prose my-3 divide-y divide-fd-border rounded-lg border"}>
			{listed.map((flag) => (
				<Row key={flag.name} flag={flag} />
			))}
		</div>
	);
}

type RowProps = {
	readonly flag: FlagDescriptor;
};

function Row(props: RowProps) {
	const { flag } = props;

	return (
		<div className={"grid gap-1 p-4 sm:grid-cols-[16rem_1fr] sm:gap-6"}>
			<div>
				<code className={"text-sm font-medium text-balance"}>
					<span className={"whitespace-nowrap"}>{`--${flag.name}`}</span>
					{flag.alias === undefined ? null : (
						<>
							{", "}
							<span className={"whitespace-nowrap"}>{formatAlias(flag.alias)}</span>
						</>
					)}
					{flag.metavar === undefined ? null : ` ${flag.metavar}`}
				</code>
				<Requires flag={flag} />
			</div>
			<div className={"text-sm text-fd-muted-foreground"}>
				{flag.description}
				<Default type={flag.type} />
			</div>
		</div>
	);
}

/**
 * A flag that only means something alongside another one says so here, because
 * the CLI's own description does not always — and passing it alone is silently
 * ignored rather than rejected.
 */
function Requires(props: RowProps) {
	const { flag } = props;

	if (flag.dependsOn === undefined) return null;

	const { value } = flag.dependsOn;
	const requirement =
		value === undefined
			? `--${flag.dependsOn.flag}`
			: `--${flag.dependsOn.flag} ${String(value)}`;

	return <p className={"mt-1 text-xs text-fd-muted-foreground"}>{`Requires ${requirement}`}</p>;
}

type DefaultProps = {
	readonly type: FlagType;
};

/**
 * What the flag is when it is absent.
 *
 * Lists and `File` have none to state — absent means an empty
 * list or "not given" — and neither does an optional flag, where absent is a third
 * answer the description already explains (`--force` is the case that matters).
 */
function Default(props: DefaultProps) {
	const { type } = props;

	if (type._tag === "Choice") {
		return <span className={"text-fd-foreground"}>{` (${type.choices.join(" · ")})`}</span>;
	}
	if (!("default" in type) || type.default === undefined) return null;

	return <span className={"text-fd-foreground"}>{` (default: ${String(type.default)})`}</span>;
}
