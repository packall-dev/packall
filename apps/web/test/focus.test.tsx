import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { ComponentProps } from "react";

import { DocsSearchDialog } from "../src/features/docs/search-dialog";
import { allowFocusUntilBlur } from "../src/lib/focus";

type DialogProps = {
	onSelect: () => void;
	onOpenAutoFocus: () => void;
	onCloseAutoFocus: (event: Event) => void;
};

const dialog = vi.hoisted((): Partial<DialogProps> => ({}));

vi.mock("fumadocs-ui/components/dialog/search", async (importOriginal) => {
	const capture = (props: ComponentProps<"div"> & Partial<DialogProps>) => {
		const { onSelect, onOpenAutoFocus, onCloseAutoFocus, children } = props;
		if (onSelect) dialog.onSelect = onSelect;
		if (onOpenAutoFocus) dialog.onOpenAutoFocus = onOpenAutoFocus;
		if (onCloseAutoFocus) dialog.onCloseAutoFocus = onCloseAutoFocus;
		return children;
	};
	const names = Object.keys(await importOriginal<object>());
	return {
		...Object.fromEntries(names.map((name) => [name, () => null])),
		SearchDialog: capture,
		SearchDialogContent: capture,
	};
});

/** The focus rules of a browser that these tests need. The web tests run without a DOM. */
class FakeElement extends EventTarget {
	readonly style = { outline: "" };
	readonly #isControl: boolean;
	readonly #isHidden: boolean;
	#attribute: number | undefined;

	constructor(options: { isControl?: boolean; isHidden?: boolean } = {}) {
		super();
		this.#isControl = options.isControl ?? false;
		this.#isHidden = options.isHidden ?? false;
	}

	get tabIndex() {
		return this.#attribute ?? (this.#isControl ? 0 : -1);
	}

	set tabIndex(value: number) {
		this.#attribute = value;
	}

	get hasTabIndex() {
		return this.#attribute !== undefined;
	}

	removeAttribute() {
		this.#attribute = undefined;
	}

	focus() {
		if (this.#isHidden || (!this.#isControl && !this.hasTabIndex)) return;
		moveFocus(this);
	}
}

const page: { activeElement: FakeElement | undefined } = { activeElement: undefined };

function moveFocus(to: FakeElement | undefined) {
	const from = page.activeElement;
	page.activeElement = to;
	from?.dispatchEvent(new Event("blur"));
}

function openSearch() {
	renderToStaticMarkup(<DocsSearchDialog open onOpenChange={() => undefined} />);
	dialog.onOpenAutoFocus?.();
	moveFocus(new FakeElement({ isControl: true }));
}

function closeSearch() {
	moveFocus(undefined);
	dialog.onCloseAutoFocus?.(new Event("close", { cancelable: true }));
}

beforeEach(() => {
	page.activeElement = undefined;
	vi.stubGlobal("document", page);
	vi.stubGlobal("HTMLElement", FakeElement);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

it("keeps content focusable while the window is away, and no longer than its focus", () => {
	const content = new FakeElement();
	allowFocusUntilBlur(content as unknown as HTMLElement);
	content.focus();

	content.dispatchEvent(new Event("blur"));
	expect.soft(content.hasTabIndex).toBe(true);

	moveFocus(undefined);
	expect.soft(content.hasTabIndex).toBe(false);
});

it("returns focus to the control that opened search", () => {
	const opener = new FakeElement({ isControl: true });
	opener.focus();
	openSearch();
	closeSearch();

	expect.soft(page.activeElement).toBe(opener);
	expect.soft(opener.hasTabIndex).toBe(false);
});

it("returns focus to the skip link's target", () => {
	const content = new FakeElement();
	allowFocusUntilBlur(content as unknown as HTMLElement);
	content.focus();
	openSearch();
	expect.soft(content.hasTabIndex).toBe(false);

	closeSearch();
	expect.soft(page.activeElement).toBe(content);
});

it("leaves an opener that is now hidden as it was", () => {
	const opener = new FakeElement({ isControl: true, isHidden: true });
	page.activeElement = opener;
	openSearch();
	closeSearch();

	expect.soft(page.activeElement).toBeUndefined();
	expect.soft(opener.hasTabIndex).toBe(false);
});

it("does not go back to the opener once a result is chosen", () => {
	const opener = new FakeElement({ isControl: true });
	opener.focus();
	openSearch();
	dialog.onSelect?.();
	closeSearch();

	expect(page.activeElement).toBeUndefined();
});
