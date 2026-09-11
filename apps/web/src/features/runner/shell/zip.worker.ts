import { createZip } from "./zip";

type Entry = { readonly path: string; readonly bytes: Uint8Array };

self.addEventListener("message", (event: MessageEvent<ReadonlyArray<Entry>>) => {
	const zip = createZip(event.data);
	// This is WorkerGlobalScope.postMessage, whose second argument is a transfer list, not an origin.
	// oxlint-disable-next-line unicorn/require-post-message-target-origin
	self.postMessage(zip, { transfer: [zip.buffer] });
});
