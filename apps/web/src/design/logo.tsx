import { appConfig } from "@/configs/app.config";
import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
};

/**
 * The crate, then the name in the terminal's font. The wordmark inherits its colour, and only the
 * mark sets the accent.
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
 * The geometry of `public/favicon.svg`, drawn as a stroke so it sits on any background. The favicon
 * fills its faces because it has to stay legible at 16px. The stroke is lucide's weight, to match
 * the other icons.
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
