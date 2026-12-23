import { useForm, useSelector } from "@tanstack/react-form";

import type { PropsWithChildren } from "react";
import { createContext, use, useMemo, useRef, useState } from "react";

import { Setting } from "@packall/plugin";
import type { CommandState, FlagKey } from "./command";
import { defaultValues, setFlags, toDisplay } from "./command";
import { SettingsScope } from "./settings-scope";
import { toSearchString } from "./share";
import { createArtifactStore } from "./shell/artifacts";
import type { AttachedFile } from "./shell/session";
import type { RunRequest } from "./terminal";

type Props = {
	/** The command a link opens the page with. */
	initial?: CommandState | undefined;
};

/** Derived, because `useForm`'s return type is a deep generic over `defaultValues`. */
type Workspace = ReturnType<typeof useWorkspaceValue>;

const WorkspaceContext = createContext<Workspace | undefined>(undefined);

/**
 * The command, and the tab it runs in. Mounted above the route that chooses the canvas, because a
 * route change unmounts its children, and a terminal below it would start again on an empty
 * filesystem.
 */
export function WorkspaceProvider(props: PropsWithChildren<Props>) {
	const { initial, children } = props;

	const workspace = useWorkspaceValue(initial);

	return <WorkspaceContext value={workspace}>{children}</WorkspaceContext>;
}

export function useWorkspace(): Workspace {
	const workspace = use(WorkspaceContext);

	if (workspace === undefined) throw new Error("useWorkspace outside a WorkspaceProvider");

	return workspace;
}

function useWorkspaceValue(opening: CommandState | undefined) {
	// Only the first value counts. After that the address follows the command.
	const [initial] = useState(opening);

	// Empty unless a link says otherwise, so the first command is the visitor's own.
	const [specs, setSpecs] = useState<ReadonlyArray<string>>(initial?.specs ?? []);
	const [request, setRequest] = useState<RunRequest | undefined>(undefined);
	const [files, setFiles] = useState<ReadonlyArray<AttachedFile>>([]);

	const form = useForm({ defaultValues: initial?.values ?? defaultValues });
	const values = useSelector(form.store, (state) => state.values);

	// One store for the life of the tab, because the artifacts exist only in its filesystem.
	const artifacts = useMemo(createArtifactStore, []);

	const view = useConfigureView();

	// Every packages input on the page. Both layouts mount one and CSS hides
	// whichever does not fit the screen, so there are two of them in the tree.
	const specsInputs = useRef(new Set<HTMLInputElement>());

	const state: CommandState = { specs, values };
	const display = toDisplay(state);
	const search = toSearchString(state);
	const flags = setFlags(state);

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
	 * Passes `defaultValues`, because the form's own defaults are the ones a link opened with.
	 *
	 * Without `keepDefaultValues`, `reset` rewrites the form's defaults, and `useForm` then calls
	 * `form.update` with this provider's options, which still hold the link's values, and restores
	 * every flag.
	 *
	 * The route empties the URL.
	 */
	function clear() {
		setSpecs([]);
		form.reset(defaultValues, { keepDefaultValues: true });
	}

	/** Returns one flag to its default. */
	function resetFlag(key: FlagKey) {
		form.setFieldValue(key, defaultValues[key]);
	}

	function specsInputRef(input: HTMLInputElement) {
		specsInputs.current.add(input);

		return () => {
			specsInputs.current.delete(input);
		};
	}

	/** Focuses the packages input that is showing, for the `--spec` row. */
	function focusSpecs() {
		for (const input of specsInputs.current) {
			if (!input.checkVisibility()) continue;

			input.focus();
			return;
		}
	}

	/** Hands a line to the terminal. A new object every time, so the same command can run twice. */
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
		resetFlag,
		specsInputRef,
		focusSpecs,
	};
}

/**
 * What the configure canvas is showing: core or plugin flags, the group or plugin within each, and
 * which of a plugin's groups are collapsed. Kept out of the URL, which describes a command, and
 * held by the provider so it survives a trip to the terminal.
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
