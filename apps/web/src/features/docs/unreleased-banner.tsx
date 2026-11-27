import { Banner } from "fumadocs-ui/components/banner";

import { appConfig } from "@/configs/app.config";

/** Whether this deployment documents changes that are not released yet. */
const unreleased = import.meta.env.VITE_UNRELEASED === true;

/** Tells a reader on the `next` deployment that the released docs are elsewhere. */
export function UnreleasedBanner() {
	if (!unreleased) return null;

	return (
		<Banner id={"unreleased"}>
			These docs describe changes that are not released yet.&nbsp;
			<a className={"underline"} href={`${appConfig.url}/docs`}>
				Read the released docs
			</a>
		</Banner>
	);
}
