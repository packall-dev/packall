import { createZip } from "./zip";

type Entry = { readonly path: string; readonly bytes: Uint8Array };

// This is WorkerGlobalScope.postMessage, whose second argument is a transfer
// list, not an origin, so the window-only lint rule below does not apply.
const reply = async (entries: ReadonlyArray<Entry>): Promise<void> => {
	try {
		const zip = await createZip(entries);
		// oxlint-disable-next-line unicorn/require-post-message-target-origin
		self.postMessage({ zip }, { transfer: [zip.buffer] });
	} catch (cause) {
		// A rejection here never reaches the page's `error` listener, so it is sent back as a message.
		// oxlint-disable-next-line unicorn/require-post-message-target-origin
		self.postMessage({ error: cause instanceof Error ? cause.message : String(cause) });
	}
};

self.addEventListener("message", (event: MessageEvent<ReadonlyArray<Entry>>) => reply(event.data));
