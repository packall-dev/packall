/** `1536` -> `"1.5 KB"`. Decimal units, because that is what registries report. */
export const formatBytes = (value: number): string => {
	if (!Number.isFinite(value) || value < 0) return "?";
	if (value < 1000) return `${value} B`;
	const units = ["KB", "MB", "GB", "TB"];
	let scaled = value / 1000;
	let unit = 0;
	while (scaled >= 1000 && unit < units.length - 1) {
		scaled /= 1000;
		unit += 1;
	}
	return `${scaled < 10 ? scaled.toFixed(1) : Math.round(scaled)} ${units[unit]}`;
};
