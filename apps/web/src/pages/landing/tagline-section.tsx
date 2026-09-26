import { Container } from "@/design/container";
import { Tagline } from "./tagline";

export function TaglineSection() {
	return (
		<section className={"border-t border-terminal-line py-24"}>
			<Container>
				<Tagline
					text={
						"Every dependency it needs, verified, in a layout your registry already understands."
					}
				/>
			</Container>
		</section>
	);
}
