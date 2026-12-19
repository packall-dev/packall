/**
 * Makes `target` focusable until focus leaves it. Left focusable, a page's content
 * would take the focus of every click in it, and the next Tab would start from its top.
 */
export function allowFocusUntilBlur(target: HTMLElement) {
	function handleBlur() {
		// The window lost focus, and gives it back to `target` on return.
		if (document.activeElement === target) return;

		target.removeAttribute("tabindex");
		target.removeEventListener("blur", handleBlur);
	}

	target.tabIndex = -1;
	target.style.outline = "none";
	target.addEventListener("blur", handleBlur);
}
