import { homedir } from "node:os";
import { posix, win32 } from "node:path";

export type UserConfigDirOptions = {
	readonly platform?: NodeJS.Platform | undefined;
	readonly env?: Readonly<Record<string, string | undefined>> | undefined;
	readonly homeDir?: string | undefined;
};

function safeHomedir(): string | undefined {
	try {
		const home = homedir();
		return home.length > 0 ? home : undefined;
	} catch {
		return undefined;
	}
}

function trimmed(value: string | undefined): string | undefined {
	if (value === undefined) return undefined;
	const clean = value.trim();
	return clean.length > 0 ? clean : undefined;
}

/**
 * Resolves the OS user configuration directory under which Packall looks for
 * `packall/packall.config.json`.
 *
 * - Windows (`win32`): `APPDATA`, or `<home>\AppData\Roaming`
 * - macOS (`darwin`): absolute `XDG_CONFIG_HOME` when set, else `<home>/Library/Application Support`
 * - Linux and other POSIX systems: absolute `XDG_CONFIG_HOME` when set, else `<home>/.config`
 *
 * Returns `undefined` when neither an environment override nor a home directory is available.
 * @since next
 */
export function userConfigDir(options?: UserConfigDirOptions): string | undefined {
	const platform = options?.platform ?? process.platform;
	const env = options?.env ?? process.env;
	const home = options?.homeDir !== undefined ? trimmed(options.homeDir) : safeHomedir();

	if (platform === "win32") {
		const appData = trimmed(env["APPDATA"]);
		if (appData !== undefined) return appData;
		return home === undefined ? undefined : win32.join(home, "AppData", "Roaming");
	}

	const xdg = trimmed(env["XDG_CONFIG_HOME"]);
	if (xdg !== undefined && xdg.startsWith("/")) return xdg;
	if (home === undefined) return undefined;

	return platform === "darwin"
		? posix.join(home, "Library", "Application Support")
		: posix.join(home, ".config");
}

/**
 * Resolves the OS user configuration directory and home directory for `host.resolveConfig`.
 * @since next
 */
export function userConfigLocations(options?: UserConfigDirOptions): {
	readonly userConfigDir?: string | undefined;
	readonly homeDir?: string | undefined;
} {
	const configDir = userConfigDir(options);
	const home = options?.homeDir !== undefined ? trimmed(options.homeDir) : safeHomedir();
	return {
		...(configDir === undefined ? {} : { userConfigDir: configDir }),
		...(home === undefined ? {} : { homeDir: home }),
	};
}
