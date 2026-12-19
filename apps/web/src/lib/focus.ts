/**
 * Makes `target` focusable until focus leaves it. Left focusable, a page's content
 * would take the focus of every click in it, and the next Tab would start from its top.
 */
export function allowFocusUntilBlur(target: HTMLElement) {
	target.tabIndex = -1;
	target.style.outline = "none";
	target.addEventListener("blur", () => target.removeAttribute("tabindex"), { once: true });
}
