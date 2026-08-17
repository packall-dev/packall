/**
 * `runner` — running `packall` in the page.
 *
 * The workspace owns the command and the tab; the canvases render one view of
 * it each. `layouts/runner` arranges them and `routes/run.tsx` supplies the
 * state, which is why the pieces below are public surface rather than
 * internals.
 */

export { Artifacts } from "./artifact-view.js";
export { ConfigurePanel } from "./configure-panel.js";
export { SectionLabel } from "./chrome.js";
export { CommandBlock, ContextRail, WorkspaceActions, WorkspaceDetails } from "./context-rail.js";
// The URL side of the same feature. The route reads the command out of the
// search on the way in and writes it back on every change.
export { fromSearch, toSearch, validateSearch } from "./share.js";
export { CommandTerminal } from "./terminal.js";
export { TerminalCanvas } from "./terminal-canvas.js";
export { useWorkspace, WorkspaceProvider } from "./workspace.js";
