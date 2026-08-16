import { appConfig } from "@/configs/app.config";
import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
};

/**
 * The brand lockup: the crate, then the name in the terminal's font.
 *
 * The wordmark inherits its colour rather than setting one, so the same lockup
 * reads correctly in the nav and again in the landing footer's dim row. Only the
 * mark insists on the accent, because that green is the brand.
 */
export function Logo(props: Props) {
	const { className } = props;

	return (
		<span className={cn("inline-flex items-center gap-2", className)}>
			<LogoMark />
			<span className={"font-mono font-medium tracking-tight"}>{appConfig.name}</span>
		</span>
	);
}

/**
 * The crate, as the page draws it rather than as the tab does.
 *
 * The same geometry as `public/favicon.svg` and deliberately not the same
 * drawing. The favicon fills the faces and cuts the seams in its tile's colour,
 * because it has a tile and has to survive being 16px wide; here the seams are
 * gaps and the mark is a stroke, so it sits on whatever background it is put on.
 *
 * Stroked at lucide's weight — 2 on a 24 grid, round joins — because every other
 * icon on this site is a lucide one, and a mark drawn at a different weight
 * beside them reads as a mistake rather than as a logo.
 */
function LogoMark() {
	return (
		<svg
			aria-hidden
			className={"size-5 text-terminal-accent"}
			fill={"none"}
			stroke={"currentColor"}
			strokeLinecap={"round"}
			strokeLinejoin={"round"}
			strokeWidth={2}
			viewBox={"0 0 24 24"}
			xmlns={"http://www.w3.org/2000/svg"}
		>
			<path d={"M12 2 20.66 7 20.66 17 12 22 3.34 17 3.34 7Z"} />
			<path d={"M12 12 3.34 7M12 12 20.66 7M12 12v10"} />
		</svg>
	);
}
