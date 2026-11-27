import { Link } from "@tanstack/react-router";
import { Banner } from "fumadocs-ui/components/banner";

import type { EditionNotice } from "./versions";

type Props = {
	notice: EditionNotice;
};

export function EditionBanner(props: Props) {
	const { notice } = props;
	const { kind, pkg, version, latest, href } = notice;
	const link = (
		<Link
			className={"underline"}
			params={{ _splat: href.slice("/docs/".length) }}
			to={"/docs/$"}
		>
			Read {latest}, the latest release
		</Link>
	);

	return (
		<Banner>
			{kind === "unreleased"
				? "This edition documents changes that are not released yet."
				: `This is the documentation for @packall/${pkg} ${version}.`}
			&nbsp;{link}
		</Banner>
	);
}
