import { createZip } from "./zip";
import type { Entry, Reply } from "./zip";

const send = (reply: Reply, transfer: Array<Transferable> = []) => {
	// WorkerGlobalScope.postMessage has no target origin; the window-only lint rule cannot distinguish it.
	// oxlint-disable-next-line unicorn/require-post-message-target-origin
	self.postMessage(reply, { transfer });
};

const reply = async (entries: ReadonlyArray<Entry>): Promise<void> => {
	try {
		const zip = await createZip(entries);
		send({ zip }, [zip.buffer]);
	} catch (cause) {
		// A rejection here never reaches the page's `error` listener, so it is sent back as a message.
		send({ error: cause instanceof Error ? cause.message : String(cause) });
	}
};

self.addEventListener("message", (event: MessageEvent<ReadonlyArray<Entry>>) => reply(event.data));
