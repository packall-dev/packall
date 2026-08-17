/**
 * Which canvas is showing.
 *
 * The frame takes this as a prop rather than reading it: what the path means is
 * the route's question, and answering it in two places is two answers that can
 * disagree. See `useMode` in `routes/run.tsx`.
 */

export type RunnerMode = "configure" | "run";
