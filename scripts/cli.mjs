#!/usr/bin/env node
/**
 * Dev launcher: `pnpm cli <args>` — build if needed, then run the CLI as if you
 * had invoked the installed `npmb` from wherever you are standing.
 *
 * Two problems this exists to solve, both of them about *where* the command
 * runs rather than what it does.
 *
 * `pnpm run` executes a script from the directory of the package.json that
 * declares it — the repo root — no matter which directory you typed the
 * command in. So `--out ./bundle` would quietly write to the repo root instead
 * of next to you. `INIT_CWD` is the one thing pnpm leaves pointing at the
 * caller, so we restore it before handing over.
 *
 * And the build cannot be a turbo task. Turbo runs tasks with the package
 * directory as cwd *and* overwrites `INIT_CWD` with it, which puts the caller's
 * location permanently out of reach — a relative `--out` then lands in
 * `packages/cli`. The build is still turbo's job; only the run is not.
 */
import { spawnSync } from "node:child_process";

// stdout -> our stderr (fd 2), so turbo's progress lines cannot corrupt the
// CLI's own stdout. That is what keeps `pnpm cli … --json | jq` working.
// One string rather than an args array: with `shell: true` Node deprecates the
// array form (DEP0190), and there is nothing user-supplied to escape here.
const build = spawnSync(
	"pnpm exec turbo run build --filter=@packall/cli --output-logs=errors-only --no-update-notifier",
	{ stdio: ["ignore", 2, "inherit"], shell: true },
);

if (build.status !== 0) process.exit(build.status ?? 1);

if (process.env.INIT_CWD !== undefined) process.chdir(process.env.INIT_CWD);

await import("../packages/cli/dist/bin.js");
