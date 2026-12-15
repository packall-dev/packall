import { mkdir, readFile, writeFile } from "node:fs/promises";

import approvals from "./approvals.json" with { type: "json" };
import catalog from "./catalog.json" with { type: "json" };
import { selectIcons } from "./catalog.ts";
import { displays } from "./registrations.ts";
import { writeImages } from "./write.ts";

const { images, files, notices, warnings } = selectIcons(displays, catalog, approvals);
for (const warning of warnings) console.warn(warning);

const output = new URL("../../generated/", import.meta.url);
await mkdir(output, { recursive: true });
await writeImages(new URL("../../public/runner-icons/", import.meta.url), files);
await writeFile(new URL("runner-icons.json", output), JSON.stringify({ displays, images }));
// The two generic components are always bundled with the runner.
const lucide = new URL("LICENSE", import.meta.resolve("lucide-react/package.json"));
const license = (await readFile(lucide, "utf8")).replaceAll("\r\n", "\n");
await writeFile(
	new URL("../../public/third-party-notices.txt", import.meta.url),
	notices + "\nLucide\n" + license,
);
