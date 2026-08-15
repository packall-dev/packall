/**
 * The option reference, read out of the CLI rather than written beside it.
 *
 * `descriptors` is what the parser is built from, so a renamed flag, a changed
 * default or a reworded description reaches this page in the same commit that
 * changes the tool. A hand-written table of twenty-eight flags is a second
 * declaration of the surface, and the one that goes stale first.
 */
import { descriptors } from "@packall/cli";
import type { FlagDescriptor, FlagType, FlagGroup } from "@packall/cli";

const flags: ReadonlyArray<FlagDescriptor> = Object.values(descriptors);

type FlagsProps = {
	readonly group: FlagGroup;
};

/** Every flag in one section of `--help`, in the order it appears there. */
export function Flags(props: FlagsProps) {
	const { group } = props;

	return (
		<div className={"not-prose my-6 divide-y divide-fd-border rounded-lg border"}>
			{flags
				.filter((flag) => flag.group === group)
				.map((flag) => (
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
				<code className={"text-sm font-medium"}>{signature(flag)}</code>
				<Requires flag={flag} />
			</div>
			<div className={"text-sm text-fd-muted-foreground"}>
				{flag.description}
				<Default type={flag.type} />
			</div>
		</div>
	);
}

const signature = (flag: FlagDescriptor): string => {
	const alias = flag.alias === undefined ? "" : `, -${flag.alias}`;
	const metavar = flag.metavar === undefined ? "" : ` ${flag.metavar}`;

	return `--${flag.name}${alias}${metavar}`;
};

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
 * `TextList` and `File` have none to state — absent means an empty list and
 * "not given" — and neither does an optional flag, where absent is a third
 * answer the description already explains (`--force` is the case that matters).
 */
function Default(props: DefaultProps) {
	const { type } = props;

	if (type._tag === "TextList" || type._tag === "File") return null;
	if (type._tag === "Choice") {
		return <span className={"text-fd-foreground"}>{` (${type.choices.join(" · ")})`}</span>;
	}
	if (type.default === undefined) return null;

	return <span className={"text-fd-foreground"}>{` (default: ${String(type.default)})`}</span>;
}
