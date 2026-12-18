const DISMISSED = "dismissed";

/** Dismissals this page has seen, for when no storage accepts a write. */
const remembered = new Set<string>();

const listeners = new Set<() => void>();

/**
 * One of the browser's stores, or `undefined` where reading it throws: with
 * storage blocked, the property access itself is what fails.
 */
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
 * Keeps the dismissal across visits where `localStorage` takes it, for the
 * session where only `sessionStorage` does, and for this page otherwise.
 */
export const dismiss = (key: string): void => {
	remembered.add(key);
	if (!write(store("localStorage"), key)) write(store("sessionStorage"), key);
	for (const listener of listeners) listener();
};

/** For `useSyncExternalStore`. Another tab's dismissal arrives as a `storage` event. */
export const subscribe = (listener: () => void): (() => void) => {
	listeners.add(listener);
	window.addEventListener("storage", listener);
	return () => {
		listeners.delete(listener);
		window.removeEventListener("storage", listener);
	};
};
