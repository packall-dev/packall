import { useForm, useSelector } from "@tanstack/react-form";

import type { PropsWithChildren } from "react";
import { createContext, use, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Setting } from "@packall/plugin";
import type { CommandState, FlagKey } from "./command";
import { defaultValues, setFlags, toDisplay } from "./command";
import { SettingsScope } from "./settings-scope";
import { keepWithheld, toSearchString } from "./share";
import { createArtifactStore } from "./shell/artifacts";
import type { AttachedFile } from "./shell/session";
import type { RunRequest } from "./terminal";

type Props = {
	/** The command to open with — a link's, when the page was opened with one. */
	initial?: CommandState | undefined;
	/** Called when the composed command changes, for whoever owns the URL. */
	onChange?: ((state: CommandState) => void) | undefined;
};

/**
 * Derived rather than declared, and that is deliberate: `useForm`'s return type
 * is a deep generic over `defaultValues`, and writing it out by hand is both
 * unreadable and a second declaration to keep in step with the first.
 */
type Workspace = ReturnType<typeof useWorkspaceValue>;

const WorkspaceContext = createContext<Workspace | undefined>(undefined);

/**
 * The command, and the tab it runs in.
 *
 * Mounted above the route that chooses which canvas is visible. A route change
 * unmounts a child, so a terminal owned below it would boot a new shell on an
 * empty filesystem every time somebody went to look at a flag.
 */
export function WorkspaceProvider(props: PropsWithChildren<Props>) {
	const { initial, onChange, children } = props;

	const workspace = useWorkspaceValue(initial, onChange);

	return <WorkspaceContext value={workspace}>{children}</WorkspaceContext>;
}

export function useWorkspace(): Workspace {
	const workspace = use(WorkspaceContext);

	// A canvas rendered outside the workspace would silently have no shell and
	// no artifacts, which looks like a broken terminal rather than a missing
	// provider. Fail where the mistake is.
	if (workspace === undefined) throw new Error("useWorkspace outside a WorkspaceProvider");

	return workspace;
}

function useWorkspaceValue(
	opening: CommandState | undefined,
	onChange: ((state: CommandState) => void) | undefined,
) {
	// Read once. The URL follows the command from here on, and `restore` is how
	// it comes back the other way.
	const [initial] = useState(opening);

	// Empty, and it is a deliberate blank — until a link says otherwise. A
	// prefilled `react@18.2.0` makes the page look like a demo of itself: the
	// command is already written, so the first thing anybody does is run
	// somebody else's, and the control that matters most is the one they never
	// touched. A link is the opposite case: somebody wrote that command *for*
	// the person opening it.
	const [specs, setSpecs] = useState<ReadonlyArray<string>>(initial?.specs ?? []);
	const [request, setRequest] = useState<RunRequest | undefined>(undefined);
	const [files, setFiles] = useState<ReadonlyArray<AttachedFile>>([]);

	const form = useForm({ defaultValues: initial?.values ?? defaultValues });
	const values = useSelector(form.store, (state) => state.values);

	// One store for the life of the tab, because that is how long the artifacts
	// live: they are files in a filesystem that exists here and nowhere else,
	// and a reload is the thing that ends both.
	const artifacts = useMemo(createArtifactStore, []);

	const view = useConfigureView();

	// Every packages input on the page. Both layouts mount one and CSS hides
	// whichever does not fit the screen, so there are two of them in the tree.
	const specsInputs = useRef(new Set<HTMLInputElement>());

	const state: CommandState = { specs, values };
	const display = toDisplay(state);
	const search = toSearchString(state);
	const flags = setFlags(state);

	// The command, sent out as text rather than as the object it is built from:
	// `state` is a new object every render, and an effect that depended on it
	// would fire on every one of them. Two commands that write the same link are
	// the same command as far as anybody outside this provider is concerned.
	const announce = useEffectEvent(() => onChange?.(state));

	useEffect(() => announce(), [search]);

	const hasInput =
		values.printConfig ||
		specs.length > 0 ||
		values.specFile.length > 0 ||
		Boolean(values.npmFile || values.pypiFile);

	/** Replaces any file of the same name, so re-attaching does not accumulate. */
	function attach(file: AttachedFile | undefined) {
		if (file === undefined) return;

		setFiles((current) => [...current.filter((item) => item.path !== file.path), file]);
	}

	/**
	 * Back to an empty command line.
	 *
	 * `defaultValues` rather than a bare `form.reset()`: the form's own defaults
	 * are whatever the *link* opened with, so resetting to those would put
	 * somebody back at the command they were trying to get out of. The CLI's
	 * defaults are what an empty prompt means.
	 *
	 * **`keepDefaultValues` is what makes it stick**, and without it this
	 * silently half-works: clearing appears to do nothing to the flags. Passing
	 * values to `reset` also *rewrites* the form's defaults, and `useForm` calls
	 * `form.update(options)` on the very next render with the options object
	 * this provider passes — which still names the link's values. `update` finds
	 * a defaults change on an untouched form, which is exactly the condition it
	 * exists to handle, and puts every flag back. Keeping the defaults where
	 * they were leaves the two agreeing, so nothing is restored.
	 *
	 * The URL empties on its own, because the effect above is watching the
	 * command rather than the button.
	 */
	function clear() {
		setSpecs([]);
		form.reset(defaultValues, { keepDefaultValues: true });
	}

	/**
	 * Takes the command of the history entry Back or Forward landed on.
	 *
	 * `flushSync` so the packages and the flags change in one render. They live
	 * in two stores, and a render holding one without the other is a third
	 * command, which the effect above would push over the Forward entries.
	 */
	function restore(next: CommandState) {
		const restored = keepWithheld(next, state);
		if (toSearchString(restored) === search) return;

		flushSync(() => {
			setSpecs(restored.specs);
			form.reset(restored.values, { keepDefaultValues: true });
		});
	}

	/**
	 * One flag back to its default, which is what removing its chip means.
	 *
	 * The default rather than empty: a flag's absence and a flag set to nothing
	 * are the same thing to the command writer, and `defaultValues` is the only
	 * place that knows which is which per flag.
	 */
	function resetFlag(key: FlagKey) {
		form.setFieldValue(key, defaultValues[key]);
	}

	function specsInputRef(input: HTMLInputElement) {
		specsInputs.current.add(input);

		return () => {
			specsInputs.current.delete(input);
		};
	}

	/**
	 * Focuses the packages input that is showing.
	 *
	 * What the `--spec` row does: the flag's values are the packages list, so
	 * the row sends somebody to that list rather than holding a second one.
	 */
	function focusSpecs() {
		for (const input of specsInputs.current) {
			if (!input.checkVisibility()) continue;

			input.focus();
			return;
		}
	}

	/**
	 * Hand a line to the terminal.
	 *
	 * A new object every time, because running the same command twice is a thing
	 * people do and an unchanged prop is not a request.
	 */
	function submit(line: string) {
		setRequest({ line });
	}

	return {
		specs,
		setSpecs,
		form,
		values,
		files,
		attach,
		artifacts,
		request,
		submit,
		display,
		search,
		flags,
		hasInput,
		...view,
		clear,
		restore,
		resetFlag,
		specsInputRef,
		focusSpecs,
	};
}

/**
 * What the configure canvas is showing: core flags or plugin flags, the
 * group or plugin within each, and which of a plugin's groups are collapsed. View state rather than command state, which is
 * why it is here and not in the URL: `validateSearch` would strip a parameter
 * naming no flag, and rightly — a link describes a command, not which tab
 * somebody had open. Held by the provider so the choice survives a trip to the
 * terminal and back.
 */
function useConfigureView() {
	const [group, setGroup] = useState<Setting.Group>(Setting.Group.Input);
	const [scope, setScope] = useState<SettingsScope>(SettingsScope.Core);
	// Unset until chosen, which `ConfigurePanel` reads as the first plugin.
	const [plugin, setPlugin] = useState<string | undefined>(undefined);
	// Every section starts open, so only the closed ones are kept.
	const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

	function setSectionOpen(section: string, isOpen: boolean) {
		setCollapsed((current) => {
			if (current.has(section) !== isOpen) return current;
			const next = new Set(current);
			if (isOpen) next.delete(section);
			else next.add(section);
			return next;
		});
	}

	return { group, setGroup, scope, setScope, plugin, setPlugin, collapsed, setSectionOpen };
}
