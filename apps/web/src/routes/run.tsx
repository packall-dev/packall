import {
	createFileRoute,
	Outlet,
	useHydrated,
	useNavigate,
	useRouterState,
} from "@tanstack/react-router";

import { useEffect, useEffectEvent } from "react";

import { appConfig } from "@/configs/app.config";
import {
	fromSearch,
	isStaleAddress,
	toSearch,
	useWorkspace,
	validateSearch,
	WorkspaceProvider,
} from "@/features/runner";
import type { RunnerMode } from "@/layouts/runner";
import { RunnerLayout } from "@/layouts/runner";
import { LINK_PREVIEWS_PATH, seo } from "@/lib/seo";

export const Route = createFileRoute("/run")({
	component: RunRoute,
	head: ({ match }) =>
		seo({
			title: `${appConfig.name} runner | Run the CLI in your browser`,
			description: `Run ${appConfig.name}'s real CLI in a browser, choose packages, and download the bundle.`,
			path: match.pathname,
			image: `${LINK_PREVIEWS_PATH}/run.png`,
			imageAlt: `${appConfig.name} runner: Run ${appConfig.name} in your browser`,
		}),
	validateSearch,
});

function RunRoute() {
	const search = Route.useSearch();
	const mode = useMode();

	// The page is prerendered without a query, so the first render in the browser
	// has to show an empty command too. The new `key` then starts the workspace
	// again with the link's command.
	const isHydrated = useHydrated();

	return (
		<WorkspaceProvider
			key={isHydrated ? "link" : "prerendered"}
			initial={isHydrated ? fromSearch(search) : undefined}
		>
			<Frame isHydrated={isHydrated} mode={mode} />
		</WorkspaceProvider>
	);
}

/**
 * Which canvas the path names. Reads the pathname rather than `useMatchRoute`, which would fail to
 * type-check on a clean checkout, where `routeTree.gen.ts` lacks the child routes.
 */
const useMode = (): RunnerMode => {
	const pathname = useRouterState({ select: (state) => state.location.pathname });

	return pathname.endsWith("/configure") ? "configure" : "run";
};

type FrameProps = {
	/** False until the workspace holds the command from the link. */
	isHydrated: boolean;
	mode: RunnerMode;
};

/** Reads the workspace, so it renders inside the workspace's provider. */
function Frame(props: FrameProps) {
	const { isHydrated, mode } = props;

	const { display, hasInput, search, specs, submit, values } = useWorkspace();
	const navigate = useNavigate();
	const isStale = useRouterState({
		select: ({ location }) => isHydrated && isStaleAddress(location, search),
	});

	/* `replace`, so Back leaves the runner instead of stepping through edits. `resetScroll:
	   false`, because the router otherwise scrolls to the top on every click of a flag. `to` is
	   named because it would otherwise resolve to the parent route and close the flags on
	   `/run/configure`. It is written out twice because its type accepts a literal and not a
	   union. */
	const writeAddress = useEffectEvent(() => {
		const next = toSearch({ specs, values });

		if (mode === "configure") {
			void navigate({
				to: "/run/configure",
				search: next,
				replace: true,
				resetScroll: false,
			});
			return;
		}

		void navigate({ to: "/run", search: next, replace: true, resetScroll: false });
	});

	// Going Back from one canvas to the other lands on an entry holding an older
	// command, so this runs when the address changes as well as the command.
	useEffect(() => {
		if (isStale) writeAddress();
	}, [isStale, search]);

	/**
	 * Submits before navigating. This route mounts the terminal and only hides it while the flags
	 * show, so it is already listening.
	 */
	function handleRun() {
		if (!hasInput) return;

		submit(display);
		if (mode === "configure") {
			// `search: true` carries the current search across. The command is in the URL, so
			// dropping it would open a different one.
			void navigate({ to: "/run", search: true, resetScroll: false });
		}
	}

	return (
		<RunnerLayout isBlocked={!hasInput} mode={mode} onRun={handleRun}>
			<Outlet />
		</RunnerLayout>
	);
}
