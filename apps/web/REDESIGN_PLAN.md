# Website redesign plan: landing page and browser runner

**Status:** proposed for review. This is an implementation plan, not a settled
requirement or decision record. It deliberately lives with the web app rather than in
`notes/`, whose four documents are the project's permanent documentation.

## Outcome

Make the home page explain _why packall exists_ in one screen, then lead directly to a
focused browser workspace where people can configure a bundle, run the real CLI, and
download the resulting artifacts without losing work while moving between the two views.

The visual direction remains Packall's: restrained terminal surfaces, the existing
blue-grey / green token palette, real CLI evidence, and both light and dark themes. The
runner borrows the interaction architecture of [Better T Stack's Stack
Builder](https://www.better-t-stack.dev/new): persistent current-selection context,
grouped configuration, a generated command, and a clear configure/run mode. It does
not borrow its branding, copy, assets, or component code.

Credit it in the source rather than in the interface: a TSDoc line on the `/run` route
naming [Better T Stack](https://www.better-t-stack.dev/new). Since nothing of theirs is
being redistributed — no branding, copy, assets, or component code — the debt is one
developer's to another, and the place a developer looks is the file. A line of running
text under the terminal was addressing the wrong audience. Do not put it in the
landing-page footer or in general Packall attribution either.

## Non-negotiable product contracts

- `/` keeps **recorded** real terminal output only. It must not load `just-bash`, boot a
  shell, or become a second runner.
- `/run` continues to execute the published `@packall/cli` command through the existing
  browser shell. Controls must still derive from the CLI descriptors; there is no
  parallel flag schema or command parser.
- URL search is the canonical, shareable representation of command configuration.
  Invalid and unknown parameters continue to be normalized by `validateSearch`.
  Attached files, terminal history, and artifacts are intentionally excluded: they are
  private in-tab state and cannot be recreated from a link.
- A route change between `/run` and `/run/configure` must preserve the same shell,
  attached files, terminal history, and artifact store. A browser refresh or opening a
  shared link may restore the command configuration, but starts a fresh filesystem and
  therefore has no artifacts.
- Preserve current accessibility behavior: keyboard-operable controls, labelled
  icon-only artifact actions, selectable terminal output, and theme contrast in both
  palettes.

## Information architecture

### Global navigation

Use one compact navigation treatment across the home page, docs, and runner:

- Brand/logo returns to `/`.
- `Docs` and `Run` are the primary destinations; `Run` is active for both `/run` and
  `/run/configure`.
- Keep the existing search and theme controls supplied by Fumadocs.
- The shared site footer remains Packall-only. No view carries a Better T Stack
  acknowledgement; it lives in the `/run` route's TSDoc.

### Runner routes

| Route            | Purpose                                                          | Primary canvas                                               |
| ---------------- | ---------------------------------------------------------------- | ------------------------------------------------------------ |
| `/run`           | Execute and inspect the command. The default for “Try it” links. | Live terminal with the current command and artifacts nearby. |
| `/run/configure` | Assemble or revise a command before running it.                  | Package input and grouped descriptor-driven controls.        |

Both routes show a persistent workspace chrome: the current command, a `Configure` /
`Run` segmented navigation, copy action, URL-share affordance, and a concise session
notice. On wide screens the command/context rail is left-aligned and sticky; the active
canvas fills the remaining width.

On narrow screens, both runner routes are app-like viewport layouts rather than long
documents. The header and mode navigation stay at the top; the composed command and its
actions form a second sticky bar; an action bar (at minimum `Run command`, with safe
secondary actions) remains pinned at the bottom. Between them is **one and only one
scrollable workspace region**:

```text
sticky command/context
scroll: terminal or flags → artifacts
sticky actions
```

Package input belongs in the pinned command/context region, so the thing being configured
and the generated command never leave the screen. On `/run`, the same scroll region holds
the terminal followed by its artifacts; on `/run/configure`, it holds flags followed by any
existing artifacts. Use the actual available viewport height (`dvh`), safe-area padding,
and explicit scroll containers; do not rely on nested browser-page scrolling.

`/run` is deliberately the terminal-first route: it meets the existing landing-page
promise and gives a shared URL a useful destination. `/run/configure` is for choosing
packages and options, not a second destination that a user must understand before they
can run a command.

### Session model

```text
URL search  <-->  command state  <-->  descriptor-driven configuration
                       |
                       +--> generated command --> terminal request

tab-lifetime workspace (not serialized)
  shell filesystem + attached files + terminal history + artifacts
       survives /run <--> /run/configure; resets on browser refresh
```

Build a parent `/run` workspace route that owns both kinds of state. Its child routes
only choose the visible canvas. Keep the terminal and artifact store mounted under that
parent while switching child views; do not recreate them from route-local component
state. If a hidden terminal needs a resize after returning to `/run`, expose an explicit
layout/resize hook rather than remounting the shell.

## Landing page

### Narrative and layout

1. **Hero — the air-gap problem and a real result.** Use a short eyebrow (“npm,
   behind a firewall”), the existing concrete headline, one-sentence value proposition,
   and two actions: primary `Try in browser` → `/run`, secondary `Read the guide` →
   getting started. Place one recorded closure transcript beside or directly beneath the
   copy. On mobile it stacks copy, actions, then transcript.
2. **Proof strip.** A compact, scannable row states the three guarantees: complete
   dependency closure, integrity verification, import-ready registry layout. It replaces
   decorative statistics; every claim must be supported by existing documented behavior.
3. **Workflow.** Keep the three stages — inspect, bundle, carry/import — but make the
   commands the visual spine and keep explanations short. The resulting bundle manifest
   and checksum story belongs here, not as generic feature-card prose.
4. **Decision support.** Retain the platform-pruning comparison with the two genuine
   transcripts. Pair it with a concise explanation of why it matters for restricted
   networks.
5. **Browser runner invitation.** Explain the real in-browser CLI, downloadable outputs,
   private in-tab files, and URL-shareable configuration. Link directly to `/run` and
   show a recorded runner-like frame, never a live terminal.
6. **Next step/footer.** Keep the four documentation paths for users who need details.
   The shared footer contains Packall product links and GitHub only.

### Visual rules

- Treat terminal blocks as evidence, not decoration: recessed `terminal-screen` surface,
  monospace output, scroll only where column alignment matters.
- Prefer square-ish, low-radius panels and fine rules over gradients, oversized blobs, or
  dashboard chrome. The site should feel like a reliable CLI companion.
- Keep the current semantic token roles (`terminal-*`) and never introduce raw colours
  into route components. Verify both themes after each major layout change.
- Use the existing `Container`, `Logo`, `Transcript`, and layout options where their
  responsibility stays the same; extract only new, genuinely shared page chrome.

## Runner experience

### Persistent context rail

- Show the composed `packall …` command at all times, with copy and clear actions.
  Preserve the current long-command truncation and full-command tooltip behavior.
- Give `Configure` and `Run` equal, obvious tab-like links. The active state comes from
  the route, not local toggle state, so back/forward navigation remains truthful.
- Display a small status line: “Configuration is in this URL. Files and artifacts stay in
  this tab.” This makes the persistence boundary clear before a user refreshes.
- Show artifacts in the rail after the first result, retaining its current download,
  delete, filtering, and provenance behavior. On compact screens, artifacts are the
  final section of the one central scroll region, after the terminal on `/run` or after
  flags on `/run/configure`.

### `/run/configure`

- Keep package specs in the pinned command/context region as the high-priority input,
  then show descriptor groups in the central scroll region in the existing CLI order:
  Input, Selection, Output, Registry, Other. Existing artifacts follow the flags in that
  same region.
- Turn the groups into compact, collapsible sections only if testing shows the full list
  overwhelms the page; do not hide flags merely to mimic Better T Stack. The generated
  command remains visible while any section is open.
- File controls retain their browser-local attachment model and clearly show the selected
  file name. Do not place file contents or paths in share URLs.
- A prominent sticky `Run command` action goes to `/run` and submits the exact displayed
  command after the destination terminal is ready. The route change must not cause the
  workspace to reset. Keep clear/reset away from this primary action or require a clear
  confirmation, since it changes the command and its share URL.

### `/run`

- Make the terminal the dominant canvas. Keep its terminal semantics intact: click-to-
  focus behavior, text selection, auto-resize, scroll stability, and real shell prompt.
- The runner can execute the current command from the persistent command block; commands
  typed directly into the terminal remain supported.
- Keep the artifact panel close to output, but visually secondary. It appears only after
  a run produces artifacts, as it does today.
- Provide a clear `Configure command` route link when the command is empty or blocked;
  copying remains available even for incomplete commands.

## Implementation sequence

1. **Record acceptance tests before moving UI.** Extend runner tests for both child
   routes, URL normalization, and the parent-owned workspace lifetime. Add focused
   component tests for the route tabs and state boundary; retain the existing share and
   artifact tests.
2. **Refactor runner ownership without changing behavior.** Split the current `Builder`
   into a parent workspace/state owner and narrower command, configure, terminal, and
   artifacts views. Keep descriptor, URL conversion, session, and artifact logic in their
   current feature homes unless a concrete ownership change requires a move.
3. **Introduce nested file routes.** Convert `routes/run.tsx` into the `/run` parent and
   add index/configure children following TanStack Router's file-route convention.
   Regenerate the route tree through the project workflow; do not hand-edit
   `routeTree.gen.ts`.
4. **Build the persistent workspace shell.** Wire route-aware navigation, responsive
   grid/stack layout, command actions, session notice, and the mounted workspace
   providers. On narrow screens, establish the `dvh` viewport, sticky command and action
   bars, and one explicit scroll region that contains terminal/flags followed by artifacts
   before styling individual controls. Confirm changing search uses `resetScroll: false`
   where configuration changes are navigations.
5. **Build the configure and run canvases.** Move existing behavior first, then apply the
   new layout. Preserve all existing shell and file-system contracts before making any
   interaction additions.
6. **Redesign the landing composition.** Reuse the real transcripts, revise hierarchy and
   copy, and retain all promised destinations.
7. **Verify in the browser and automate the durable parts.** Test desktop, narrow mobile,
   light, dark, keyboard-only, and a long shared URL. Run `pnpm check`, `pnpm test`,
   `pnpm lint`, and `pnpm build` from the repository root.

## Acceptance checklist

- Opening `/run?spec=lodash` shows the configured command; copying its URL into a new tab
  recreates that configuration and no artifacts.
- Editing a flag on `/run/configure` updates the URL without scrolling the user to the
  top. Back/forward restores the appropriate configuration.
- On a narrow device, the command/context and actions remain visible while scrolling
  terminal output or flags; artifacts follow that active content in the same and only
  scrollable workspace region.
- Running a command, then switching to `/run/configure` and back, retains terminal
  history, attached files, and produced artifacts in the same tab.
- Refreshing intentionally clears the shell filesystem and artifacts while retaining only
  URL-representable configuration.
- An attached file remains private and is never encoded in the URL or sent anywhere except
  to the in-browser filesystem.
- The landing page never downloads or boots the browser-shell chunk, and all landing
  terminal evidence remains captured from real runs.
- Both themes preserve readable text, visible focus indicators, and distinct terminal
  screen surfaces.
- No rendered view mentions Better T Stack; the acknowledgement is the `/run` route's
  TSDoc and links to its Stack Builder.

## Review decisions to settle before implementation

1. Is `/run` as the terminal-first default and `/run/configure` as the explicit editor the
   preferred naming, or should the second route be called `/run/setup`?
2. Should the configure groups be open by default for transparency, or collapsed after the
   pinned package/command area for a shorter first view?
3. Does the landing hero keep the current “Carry npm packages across an air gap” headline,
   or should the redesign include new product positioning copy?
