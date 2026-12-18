import { Boxes, Package } from "lucide-react";

import type { ReactElement } from "react";

import type { Plugin } from "@packall/plugin";
import { displays, images } from "../../../generated/runner-icons.json";

type Display = NonNullable<Plugin.Details["display"]>;
type GenericIcon = Exclude<NonNullable<Display["icon"]>, `${string}:${string}`>;
const iconById = {
	package: <Package aria-hidden className={"size-3"} />,
	boxes: <Boxes aria-hidden className={"size-3"} />,
} satisfies Record<GenericIcon, ReactElement>;
const classByColor = {
	red: "text-red-800 dark:text-red-300",
	blue: "text-blue-800 dark:text-blue-300",
} satisfies Record<NonNullable<Display["color"]>, string>;

function hint(display: unknown, key: keyof Display): unknown {
	if (display === null || typeof display !== "object" || Array.isArray(display)) return;
	return Object.getOwnPropertyDescriptor(display, key)?.value;
}

function lookup<T>(table: Readonly<Record<string, T>>, token: unknown) {
	return typeof token === "string" && Object.hasOwn(table, token) ? table[token] : undefined;
}

/** The text colour an ecosystem's display names, for anything that names it. */
export const ecosystemColor = (ecosystem: string, display: unknown = lookup(displays, ecosystem)) =>
	lookup(classByColor, hint(display, "color")) ?? "text-terminal-dim";

type Props = {
	ecosystem: string;
	display?: unknown;
};

export function EcosystemTag(props: Props) {
	const { ecosystem, display = lookup(displays, props.ecosystem) } = props;
	const icon = hint(display, "icon");
	const image = lookup<string>(images, icon);
	const color = ecosystemColor(ecosystem, display);
	return (
		<span
			className={
				"ml-1.5 inline-flex h-4 items-center gap-1 rounded border border-terminal-line px-1 " +
				`align-middle font-mono text-[10px] leading-none ${color}`
			}
		>
			{image ? (
				<img
					key={image}
					aria-hidden
					alt={""}
					loading={"lazy"}
					width={12}
					height={12}
					src={image}
					onError={(event) => {
						event.currentTarget.hidden = true;
					}}
				/>
			) : (
				lookup(iconById, icon)
			)}
			{ecosystem === "pypi" ? "PyPI" : ecosystem}
		</span>
	);
}
