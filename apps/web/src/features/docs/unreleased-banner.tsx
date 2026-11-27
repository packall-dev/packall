import { Link } from "@tanstack/react-router";
import { Banner } from "fumadocs-ui/components/banner";

type Props = {
	/** The package whose `next` edition is shown, as its directory under `/docs`. */
	pkg: string;
};

/** Tells a reader of a package's `next` edition that it documents unreleased changes. */
export function UnreleasedBanner(props: Props) {
	const { pkg } = props;

	return (
		<Banner>
			This edition documents changes that are not released yet.&nbsp;
			<Link className={"underline"} params={{ _splat: pkg }} to={"/docs/$"}>
				Read the released docs
			</Link>
		</Banner>
	);
}
