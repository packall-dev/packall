/**
 * The workspace: everything `/run` and `/run/configure` share.
 *
 * There are two kinds of state here and the difference between them is the
 * whole design:
 *
 * - **The command** — packages and flag values. It lives in the URL, so a
 *   refresh keeps it and sharing it is copying the address bar.
 * - **The tab** — the shell's filesystem, attached files, terminal history and
 *   artifacts. None of it is serialisable and none of it should be: a file you
 *   attached is yours, and a link that restored somebody else's artifacts would
 *   be claiming to have run something it did not run.
 *
 * Both are owned *here*, above the route that chooses which canvas is visible,
 * which is the point. Moving between the two views is a route change, and a
 * route change unmounts a child — so a terminal owned by the child would boot a
 * new shell, on a new empty filesystem, every time somebody went to look at a
 * flag. Owning it at the parent means the route change is a change of view and
 * nothing else.
 *
 * A refresh deliberately ends the tab half. That is not a limitation being
 * apologised for; it is the boundary the session notice states in one line,
 * before somebody discovers it by pressing F5.
 */

import { useForm, useSelector } from "@tanstack/react-form";

import type { PropsWithChildren } from "react";
import { createContext, use, useEffect, useEffectEvent, useMemo, useState } from "react";

import { FlagGroup } from "@packall/cli";
import type { CommandState, FlagKey } from "./command";
import { defaultValues, setFlags, toDisplay } from "./command";
import { toSearchString } from "./share";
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
	initial: CommandState | undefined,
	onChange: ((state: CommandState) => void) | undefined,
) {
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

	// Which flag group the configure canvas is showing. View state rather than
	// command state, which is why it is here and not in the URL: `validateSearch`
	// would strip a parameter naming no flag, and rightly — a link describes a
	// command, not which tab somebody had open. Held at this level so the choice
	// survives a trip to the terminal and back.
	const [group, setGroup] = useState<FlagGroup>(FlagGroup.Input);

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

	// The one thing Run waits for, and it is not a policy.
	//
	// `packall` with no packages and no `--file` has nothing to bundle — the CLI
	// says so and exits, which is correct and is also a wasted click. This is a
	// property of the command rather than a guess about what somebody wants.
	// Copy stays live regardless, because an incomplete command is still worth
	// taking somewhere else to finish.
	const hasInput = specs.length > 0 || (typeof values.file === "string" && values.file !== "");

	/** Replaces any file of the same name, so re-attaching does not accumulate. */
	function attach(file: AttachedFile | undefined) {
		if (file === undefined) return;

		setFiles((current) => [...current.filter((item) => item.name !== file.name), file]);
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
	 * One flag back to its default, which is what removing its chip means.
	 *
	 * The default rather than empty: a flag's absence and a flag set to nothing
	 * are the same thing to the command writer, and `defaultValues` is the only
	 * place that knows which is which per flag.
	 */
	function resetFlag(key: FlagKey) {
		form.setFieldValue(key, defaultValues[key]);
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
		group,
		setGroup,
		clear,
		resetFlag,
	};
}
