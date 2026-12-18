/** Which half of the configure canvas is showing. */
export const SettingsScope = { Core: "core", Plugins: "plugins" } as const;
export type SettingsScope = (typeof SettingsScope)[keyof typeof SettingsScope];
