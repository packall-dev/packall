import { useEffect, useRef } from "react";
import type { PropsWithChildren } from "react";

import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
	/** The delay after its trigger, for staggering neighbours. */
	delayMs?: number;
	/** Travels further and starts blurred. */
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
			// A tenth of the viewport of lead-in, so a section has arrived before anybody reads it.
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
			// Hidden in the server render too. `.reveal` in `app.css` lists what undoes it.
			data-revealed={"false"}
			style={{ transitionDelay: `${String(delayMs)}ms` }}
		>
			{children}
		</div>
	);
}
