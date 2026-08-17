/**
 * The tagline, alone in its own band.
 *
 * Nothing else in the section, because the reveal reads a word at a time and
 * anything beside it is something to look at instead.
 */

import { Container } from "./container";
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
