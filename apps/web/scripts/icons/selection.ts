import approvals from "./approvals.json" with { type: "json" };
import catalog from "./catalog.json" with { type: "json" };
import { selectIcons } from "./catalog.ts";
import { displays } from "./registrations.ts";

export { displays };
export const { images, files, notices, warnings } = selectIcons(displays, catalog, approvals);
