import { useEffect, useRef } from "react";
import type { PropsWithChildren } from "react";

import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
	/** Milliseconds behind the element that triggered with it, for a stagger. */
	delayMs?: number;
	/** The heavier arrival — more distance, and blur as well as opacity. */
	isFar?: boolean;
};

export function Reveal(props: PropsWithChildren<Props>) {
	const { className, delayMs = 0, isFar = false, children } = props;

	const ref = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const element = ref.current;

		if (element === null) return;

		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue;

					entry.target.setAttribute("data-revealed", "true");
					observer.unobserve(entry.target);
				}
			},
			// A tenth of the viewport of lead-in, so a section has visibly
			// arrived by the time it is somewhere anybody is reading.
			{ rootMargin: "0px 0px -10% 0px", threshold: 0 },
		);

		observer.observe(element);

		return () => {
			observer.disconnect();
		};
	}, []);

	return (
		<div
			ref={ref}
			className={cn("reveal", isFar && "reveal-far", className)}
			// Hidden from the server render onward. `.reveal` in `app.css` lists what
			// undoes it, including the `<noscript>` block the landing page carries.
			data-revealed={"false"}
			style={{ transitionDelay: `${String(delayMs)}ms` }}
		>
			{children}
		</div>
	);
}
