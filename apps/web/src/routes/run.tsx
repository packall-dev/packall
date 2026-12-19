import {
	createFileRoute,
	Outlet,
	useHydrated,
	useNavigate,
	useRouter,
	useRouterState,
} from "@tanstack/react-router";

import { useEffect, useEffectEvent } from "react";

import { appConfig } from "@/configs/app.config";
import {
	addressWriteFor,
	fromSearch,
	onTraversal,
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
	const navigate = Route.useNavigate();
	const { history } = useRouter();

	// Which canvas is showing. Needed *here* rather than only in `Frame`
	// because writing the command into the URL has to say where it is writing
	// it — see below.
	const mode = useMode();

	// The page is prerendered once, with no query, so the first render in the
	// browser has to be of an empty command whatever the link says. The `key`
	// then starts the workspace again with the link's.
	const isHydrated = useHydrated();

	return (
		<WorkspaceProvider
			key={isHydrated ? "link" : "prerendered"}
			initial={isHydrated ? fromSearch(search) : undefined}
			onChange={(state) => {
				const write = addressWriteFor(history, state);
				if (!isHydrated || write === undefined) return;

				const next = toSearch(state);
				const replace = write === "replace";

				/*
				 * `resetScroll: false` is what makes the URL following the
				 * controls invisible, and it is not a preference. A router
				 * treats a changed search as a navigation and a navigation as an
				 * arrival, so it scrolls to the top — which meant that clicking
				 * `--layout single`, three quarters of the way down a group of
				 * flags, threw the page back to the category bar. The command
				 * did not move; only its address did.
				 *
				 * **`to` is named, and naming it is the point.** This hook is
				 * bound to `/run`, and a navigation that leaves `to` out
				 * resolves against the route it was bound to — so writing the
				 * search from here also walked the path back to the parent, and
				 * every flag clicked on `/run/configure` put the flags away and
				 * showed the terminal. Two calls with literal paths rather than
				 * one with a computed one, for the same reason the two mode tabs
				 * are written out: `to` is typed against the generated route
				 * tree and a union does not resolve.
				 */
				if (mode === "configure") {
					void navigate({
						to: "/run/configure",
						search: next,
						replace,
						resetScroll: false,
					});
					return;
				}

				void navigate({ to: "/run", search: next, replace, resetScroll: false });
			}}
		>
			<Frame mode={mode} />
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
	mode: RunnerMode;
};

/**
 * Inside the provider, because running is the one action that is both.
 *
 * `handleRun` needs the workspace's command and the router's navigate, and a
 * component that reads the workspace has to be under it.
 */
function Frame(props: FrameProps) {
	const { mode } = props;

	const { display, hasInput, restore, submit } = useWorkspace();
	const navigate = useNavigate();
	const { history } = useRouter();

	const handleTraversal = useEffectEvent(restore);

	useEffect(() => onTraversal(history, (command) => handleTraversal(command)), [history]);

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
