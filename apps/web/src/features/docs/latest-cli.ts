import { defaultEdition } from "./versions";

const cliEditions = import.meta.glob("/content/docs/cli/versions/*/meta.json", {
	eager: true,
	import: "root",
});

/** The edition `/docs/cli` redirects to, for links that go deeper than its overview. */
export const latestCliEdition =
	defaultEdition(Object.keys(cliEditions).map((path) => path.split("/").at(-2) ?? "")) ?? "next";
