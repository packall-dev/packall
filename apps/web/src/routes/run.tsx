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
			description: `Run ${appConfig.name}'s real CLI in a browser, configure a bundle, and download the generated tarballs.`,
			path: match.pathname,
			image: `${LINK_PREVIEWS_PATH}/run.png`,
			imageAlt: `${appConfig.name} runner: Run ${appConfig.name} in your browser`,
		}),
	// Whatever somebody put in a URL, read as a command and written back out —
	// so the search this page sees is only ever parameters its own flags accept.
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
 * Which canvas the path names.
 *
 * Read from the pathname rather than from `useMatchRoute`. Both are correct;
 * this one also type-checks on a clean checkout, where `routeTree.gen.ts` has
 * not been regenerated yet and the child routes do not exist as far as the
 * router's types are concerned.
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

/**
 * Inside the provider, because running is the one action that is both.
 *
 * `handleRun` needs the workspace's command and the router's navigate, and a
 * component that reads the workspace has to be under it.
 */
function Frame(props: FrameProps) {
	const { isHydrated, mode } = props;

	const { display, hasInput, search, specs, submit, values } = useWorkspace();
	const navigate = useNavigate();
	const isStale = useRouterState({
		select: ({ location }) => isHydrated && isStaleAddress(location, search),
	});

	/*
	 * `replace`, so Back leaves the runner instead of stepping through edits.
	 *
	 * `resetScroll: false`, because the router scrolls to the top on every
	 * navigation, and a click on a flag halfway down the page is one.
	 *
	 * `to` is named because this would otherwise resolve to the parent route and
	 * close the flags on `/run/configure`. It is written out twice because its
	 * type accepts a literal and not a union.
	 */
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
	 * Run, from either canvas.
	 *
	 * Submitting before navigating rather than after, and there is nothing to
	 * wait for: the terminal is mounted by this route and merely hidden while
	 * the flags are showing, so it is already booted and already listening. The
	 * navigation is only a change of view.
	 */
	function handleRun() {
		if (!hasInput) return;

		submit(display);
		if (mode === "configure") {
			// `search: true` is the router's "carry the current search across",
			// which is the whole point of the move: the command is in the URL, so
			// dropping it here would run one command and land on another.
			void navigate({ to: "/run", search: true, resetScroll: false });
		}
	}

	return (
		<RunnerLayout isBlocked={!hasInput} mode={mode} onRun={handleRun}>
			<Outlet />
		</RunnerLayout>
	);
}
