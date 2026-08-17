/**
 * The tagline, lit one word at a time as it scrolls past.
 *
 * One observer for every word, with a trigger line a little below the middle of
 * the viewport: a word lights when it crosses that line, so the sentence
 * arrives in reading order at whatever speed the page is being scrolled, rather
 * than the whole block flipping on at once. Latched — a word that has been read
 * stays lit when the page scrolls back up.
 *
 * The muted and lit colours are in `app.css`, because the muted one is the ink
 * at a fraction of its strength and that has to be computed per theme.
 */

import { useEffect, useRef } from "react";

import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
	/** The whole line. Split on spaces, and balanced within the 680px cap. */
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
			// Bottom inset of 55%, which puts the trigger line just above the
			// middle of the viewport rather than at its foot — words light as
			// they reach where somebody is looking, not as they appear.
			{ rootMargin: "0px 0px -55% 0px", threshold: 0 },
		);

		for (const word of element.querySelectorAll("[data-word]")) observer.observe(word);

		return () => {
			observer.disconnect();
		};
	}, []);

	// Keyed by position because a tagline repeats words — "the" twice in one
	// line is ordinary — and this list is built once and never reordered, so
	// position is a stable identity here rather than the usual index-key trap.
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
				<span key={entry.id} data-word className={"tagline-word"} data-lit={"false"}>
					{`${entry.word} `}
				</span>
			))}
		</p>
	);
}
