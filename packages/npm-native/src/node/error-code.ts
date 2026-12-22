import type { ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";

const codePatterns = [
	/^npm (?:error|ERR!) code ([A-Z][A-Z0-9_]{2,59})$/,
	/^\s*(?:Error: )?(ERR_PNPM_[A-Z0-9_]{2,50})(?:\s|$)/,
	// Bun prints no codes, so these take the fixed part of its messages.
	/^error: (No version matching) /,
	/^error: GET \S+ - (\d{3})$/,
	/^error: ([A-Z][A-Za-z]{2,40}) downloading package manifest /,
];

function codeIn(line: string) {
	const text = stripVTControlCharacters(line).trimEnd();
	for (const pattern of codePatterns) {
		const code = pattern.exec(text)?.[1];
		if (code) return code;
	}
	return undefined;
}

/**
 * Watches for the first error code `child` prints. The rest of its output can hold
 * credentials in forms no filter recognizes, such as a wrapped URL or an echoed argument.
 */
export function watchErrorCode(child: Pick<ChildProcess, "stdout" | "stderr">) {
	let code: string | undefined;
	for (const input of [child.stdout, child.stderr]) {
		if (!input) continue;
		createInterface({ input }).on("line", (line) => {
			code ??= codeIn(line);
		});
	}
	return () => code;
}
