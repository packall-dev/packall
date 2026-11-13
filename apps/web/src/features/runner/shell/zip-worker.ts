import { createZip } from "./zip";

type Entry = { readonly path: string; readonly bytes: Uint8Array };

/** What `zip.worker.ts` sends back: the archive, or why there is none. */
type Reply = { readonly zip: Uint8Array } | { readonly error: string };

/** Builds a ZIP away from the UI thread, where checksumming large files cannot freeze the page. */
export const createZipInWorker = (
	entries: ReadonlyArray<Entry>,
	signal?: AbortSignal,
): Promise<Uint8Array> => {
	if (signal?.aborted === true) return Promise.reject(signal.reason);
	if (typeof Worker === "undefined") return createZip(entries);

	return new Promise((resolve, reject) => {
		const worker = new Worker(new URL("./zip.worker.ts", import.meta.url), {
			type: "module",
		});
		const finish = () => {
			worker.terminate();
			signal?.removeEventListener("abort", handleAbort);
		};
		const handleAbort = () => {
			finish();
			reject(signal?.reason);
		};

		worker.addEventListener("message", (event: MessageEvent<Reply>) => {
			finish();
			if ("zip" in event.data) resolve(event.data.zip);
			else reject(new Error(event.data.error));
		});
		worker.addEventListener("error", (event) => {
			finish();
			reject(new Error(event.message));
		});
		signal?.addEventListener("abort", handleAbort, { once: true });
		// Worker.postMessage has no target origin; the window-only lint rule cannot distinguish it.
		// oxlint-disable-next-line unicorn/require-post-message-target-origin
		worker.postMessage(entries);
	});
};
