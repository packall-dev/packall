import { Link } from "@tanstack/react-router";
import { Banner } from "fumadocs-ui/components/banner";

type Props = {
	pkg: string;
};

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
