/** Milliseconds from `now` to the next local midnight. */
export const msUntilTomorrow = (now: Date): number => {
	const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
	return midnight.getTime() - now.getTime();
};

/**
 * Calls `listener` at each local midnight and whenever the page becomes
 * visible. A device that slept, or a throttled background tab, can fire the
 * midnight timer late or never.
 */
export const subscribeToToday = (listener: () => void): (() => void) => {
	let timer: ReturnType<typeof setTimeout> | undefined;

	const arm = () => {
		clearTimeout(timer);
		// 50 ms past midnight, so the date has turned when the timer fires.
		timer = setTimeout(onChange, msUntilTomorrow(new Date()) + 50);
	};

	function onChange() {
		arm();
		listener();
	}

	const onVisibility = () => {
		if (document.visibilityState === "visible") onChange();
	};

	arm();
	document.addEventListener("visibilitychange", onVisibility);
	window.addEventListener("pageshow", onChange);

	return () => {
		clearTimeout(timer);
		document.removeEventListener("visibilitychange", onVisibility);
		window.removeEventListener("pageshow", onChange);
	};
};
