const DISMISSED = "dismissed";

/** Holds dismissals for this page when neither storage accepts the write. */
const remembered = new Set<string>();

const listeners = new Set<() => void>();

/** `undefined` when storage is blocked, which makes reading the property throw. */
const store = (kind: "localStorage" | "sessionStorage"): Storage | undefined => {
	try {
		return window[kind];
	} catch {
		return undefined;
	}
};

const read = (storage: Storage | undefined, key: string): boolean => {
	try {
		return storage?.getItem(key) === DISMISSED;
	} catch {
		return false;
	}
};

const write = (storage: Storage | undefined, key: string): boolean => {
	if (!storage) return false;
	try {
		storage.setItem(key, DISMISSED);
		return true;
	} catch {
		return false;
	}
};

export const isDismissed = (key: string): boolean =>
	remembered.has(key) || read(store("localStorage"), key) || read(store("sessionStorage"), key);

/**
 * Lasts across visits when `localStorage` accepts it, for the session when only
 * `sessionStorage` does, and until reload otherwise.
 */
export const dismiss = (key: string): void => {
	remembered.add(key);
	if (!write(store("localStorage"), key)) write(store("sessionStorage"), key);
	for (const listener of listeners) listener();
};

/** Also fires for another tab's dismissal, through the `storage` event. */
export const subscribe = (listener: () => void): (() => void) => {
	listeners.add(listener);
	window.addEventListener("storage", listener);
	return () => {
		listeners.delete(listener);
		window.removeEventListener("storage", listener);
	};
};
