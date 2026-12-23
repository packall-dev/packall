import { useEffect, useRef } from "react";

import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
	text: string;
};

export function Tagline(props: Props) {
	const { className, text } = props;

	const ref = useRef<HTMLParagraphElement>(null);

	useEffect(() => {
		const element = ref.current;

		if (element === null) return;

		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue;

					entry.target.setAttribute("data-lit", "true");
					observer.unobserve(entry.target);
				}
			},
			// Puts the trigger line just above the middle of the viewport, so words light where
			// somebody is looking.
			{ rootMargin: "0px 0px -55% 0px", threshold: 0 },
		);

		for (const word of element.querySelectorAll("[data-word]")) observer.observe(word);

		return () => {
			observer.disconnect();
		};
	}, []);

	// Keyed by position, because a tagline repeats words and the list is never reordered.
	const words = text.split(" ").map((word, index) => ({ id: `${String(index)}:${word}`, word }));

	return (
		<p
			ref={ref}
			className={cn(
				"max-w-[680px] text-4xl font-semibold text-balance md:text-5xl",
				className,
			)}
		>
			{words.map((entry) => (
				// `.tagline-word` in `app.css` sets the muted and lit colours.
				<span key={entry.id} data-word className={"tagline-word"} data-lit={"false"}>
					{`${entry.word} `}
				</span>
			))}
		</p>
	);
}
