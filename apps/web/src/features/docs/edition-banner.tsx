import { Link } from "@tanstack/react-router";
import { Banner } from "fumadocs-ui/components/banner";

import type { EditionNotice } from "./versions";

type Props = {
	notice: EditionNotice;
};

export function EditionBanner(props: Props) {
	const { notice } = props;
	const { kind, pkg, version, latest } = notice;
	const link = latest && (
		<>
			&nbsp;
			<Link
				className={"underline"}
				to={"/docs/$"}
				params={{ _splat: latest.href.slice("/docs/".length) }}
			>
				Read {latest.version}, the latest release
			</Link>
		</>
	);

	return (
		<Banner>
			{kind === "unreleased"
				? "This edition documents changes that are not released yet."
				: `This is the documentation for @packall/${pkg} ${version}.`}
			{link}
		</Banner>
	);
}
