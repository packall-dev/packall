/**
 * Which canvas is showing.
 *
 * Decided once, by the route, and passed down as a prop rather than read again
 * from the path: two places answering it are two answers that can disagree.
 */
export type RunnerMode = "configure" | "run";
