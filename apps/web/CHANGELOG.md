# @packall/web

## 0.1.9

### Patch Changes

- `--interactive` now asks its questions in the runner instead of ending the run.

  The terminal has been able to answer a prompt since it learned to lend out the keyboard;
  what it could not do was draw one, because Effect's prompts read `process.platform` and a
  page has no `process`. The `Tty` layer here now says which host this is — see the
  `@packall/cli` note — so the platform and layout questions render in the tab the same way
  they do at a workstation.

- Updated dependencies
  - @packall/core@0.5.0
  - @packall/cli@0.5.0
  - @packall/registry-npm@0.5.0

## 0.1.8

### Patch Changes

- 48c3765: Correct documentation that had drifted from the tool.

  `--file`'s help text named only a package.json and a spec list, though it has read
  lockfiles since they were added — and that one string is what `--help`, the options
  reference and the runner's controls all render.

  The package READMEs linked to `https://packall.localhost`, the local dev host, which is a
  dead link everywhere the published tarball is read. They point at the site now.
  `@packall/cli`'s README also still offered three layouts, and its `--layout` row now names
  `flat` too.

- Updated dependencies [48c3765]
  - @packall/registry-npm@0.4.1
  - @packall/core@0.4.1
  - @packall/cli@0.4.1

## 0.1.7

### Patch Changes

- Add an optional ZIP name beside the artifact filter. A named bulk download keeps each artifact's folder path and includes loose `IMPORT.md` and `bundle-manifest.json` files; an empty name still downloads every artifact separately.

## 0.1.6

### Patch Changes

- 260db45: Put download-all back on the artifact panel, as an icon on the section rule.

  It downloads what the panel shows, so filtering to three of fifty-eight downloads those
  three — the same rule `clear` has always followed. It appears at two artifacts: below that
  the row's own button is already the whole list.

  The rule is twenty rem wide and the count sits on it too, so both actions are icons now —
  the pair every row already wears, over all the rows at once — and the count is the bare
  number rather than `58 produced`, since the word beside it says what is being counted. A
  filter still reads `12 of 58`, where two numbers need to say which is which.

  The actions bar loses its `Download all` button, whose words are now the icon's tooltip.
  It acted on artifacts rather than on the command, and one action in two places a column
  apart is one place too many.

- 260db45: Implement recursive directory copy in the browser filesystem. `--layout dir` and
  `--layout flat` both finish by copying their staging tree into `--out`, and the method
  was unimplemented — the run downloaded everything and then failed with "could not write
  output tree".

  Files are recorded as artifacts by walking the source tree, not the destination: `--out`
  defaults to `.`, which already holds whatever the user put there, and walking the
  destination offered those files back as though the run had produced them.

- 260db45: `--layout flat` reports one artifact per file rather than one for the output directory.

  `dir` reports its tree as a single artifact because the paths are what make it importable,
  so the tree is the unit. Flat has no paths to preserve and every file publishes on its own,
  so a run over 56 packages said "1 artifact" while writing 58 files. It now counts each
  tarball, plus `bundle-manifest.json` and `IMPORT.md` — every loose file the run produced,
  so the total matches what `ls` shows.

  Artifacts carry a new `file` kind for those two, and the summary no longer prints a package
  count for an artifact that holds none: `bundle-manifest.json  1.6 KB  (0 packages)` read as
  a fault rather than a fact.

  The browser's artifact panel leaves the two summary files out. It answers "what did that
  command make" for the purpose of downloading one, and nobody downloads a bundle to get its
  README.

- 260db45: Fix two alignment faults in the runner's rail.

  The actions bar is `sticky` to the foot of a column that has `py-6`, and sticky sticks to
  the scrollport's content edge — so the bar stopped 24px short of the bottom and the artifact
  list scrolled visibly through the strip underneath it.

  The artifact panel's `clear` button sat on a different baseline from the count beside it.
  Both boxes were centred; the button was drawn in the default sans at `text-sm` while
  everything else on that rule is mono at `text-xs`, which put the two baselines 1.6px apart.

- Updated dependencies [260db45]
- Updated dependencies [260db45]
  - @packall/core@0.4.0
  - @packall/cli@0.4.0
  - @packall/registry-npm@0.4.0

## 0.1.5

### Patch Changes

- Updated dependencies
  - @packall/cli@0.3.3
  - @packall/core@0.3.3
  - @packall/registry-npm@0.3.3

## 0.1.4

### Patch Changes

- ca726bd: Fix the redesigned runner and finish its layout.

  The redesign shipped four faults that made `/run` unusable:

  - The route imported `Github` from `lucide-react`, which no longer exports brand
    icons. It threw during server rendering, threw again on the client fallback,
    and the page was blank. The link is GitLab's own mark, added through the
    `@svgl` registry.
  - Writing the command into the URL used the `/run`-bound `useNavigate`, and a
    navigation with no `to` resolves against the route it is bound to — so every
    flag changed on `/run/configure` walked the path back to the parent and put
    the flags away. Both destinations are now named.
  - The hidden terminal used `display: none`, which reports a content box of zero,
    so its `ResizeObserver` refit the buffer to one column and the wrap was not
    recoverable. Every run made before a trip to the flags came back as a vertical
    stripe of letters. It is now taken out of flow rather than out of layout.
  - The mode tabs carried no search, so switching canvases discarded the command.

  Layout, on top of that: the terminal fills the canvas instead of claiming a
  fraction of the viewport and is capped in width at the point extra columns stop
  being worth anything; the rail is narrower with its actions stuck to its foot;
  on narrow screens only the command and the action bar are pinned, so the
  terminal has room; and the artifact panel wears the same section heading as
  every other region, with rows that stay on one line.

  Copy and Share now report failure instead of leaving an unhandled rejection, and
  no longer claim success for a copy that did not happen.

- Updated dependencies [ca726bd]
  - @packall/registry-npm@0.3.2
  - @packall/core@0.3.2
  - @packall/cli@0.3.2

## 0.1.3

### Patch Changes

- Updated dependencies [87ed51b]
  - @packall/registry-npm@0.3.1
  - @packall/cli@0.3.1
  - @packall/core@0.3.1

## 0.1.2

### Patch Changes

- Updated dependencies [f633a71]
  - @packall/registry-npm@0.3.0
  - @packall/core@0.3.0
  - @packall/cli@0.3.0

## 0.1.1

### Patch Changes

- The site has a mark, and outside production its icon is tinted for the environment
  it came from.

  The mark is a crate in the terminal's own green. It is drawn twice, because the
  two jobs are different: `public/favicon.svg` fills the faces on a dark tile so it
  survives 16px in a tab strip, and `design/logo.tsx` strokes it at lucide's weight
  so it sits beside the site's other icons in the nav and the landing footer, in
  whichever theme is on. `favicon.ico` and `apple-touch-icon.png` are beside the SVG
  for the browsers that cannot read one.

  env.style tints the icon per environment — blue in development, amber on a Vercel
  preview, untouched in production — so the tab strip says which deployment a page
  came from.

  The environment is decided in `vite.config.ts` rather than by env.style's plugin,
  because the plugin communicates its answer by rewriting `index.html` and there is
  no `index.html` here: the head is React, in `routes/__root.tsx`. It is handed back
  to the plugin as `environment` so there is one decision rather than two.

## 0.1.0

### Minor Changes

- 2e01023: The `/run` page is now a browser terminal running the real `packall` command.

  `just-bash` supplies bash parsing, expansions, pipelines, redirects, and common
  commands over a virtual filesystem, with `packall` registered as an ordinary
  command. Non-dry runs create deterministic registry-shaped artifacts; the page
  tracks them and offers per-artifact or bulk download and deletion, while attached
  files land in the home directory.

  The shell keeps its working directory across commands, exposes only browser-safe
  commands, and gives useful answers for common requests such as `sudo`, `man`,
  `curl`, `vim`, `logout`, and `sl`. Its terminal screen is recessed in both themes.

  The CLI's prompts run in the terminal rather than a dialog. Interactive layout,
  platform, and overwrite prompts receive the line editor's keystrokes and return
  them afterwards; `--interactive` therefore works in the browser, and layout uses
  the resolved archive counts. Ctrl-C at a prompt takes the same safe default as a
  non-interactive run.

- 746c7c9: The page has a light theme, and the runner is in it.

  A terminal is monospaced and high-contrast because of what it does; it is not
  necessarily dark, and the page ships a theme toggle, so both had to work. The
  palette is now two sets of values behind one set of roles — surface, raised,
  line, ink, dim, accent — declared through `@theme inline` so the utilities emit
  `var(…)` and resolve under `.dark` rather than being baked at build time.

  Not an inversion. Lightness runs the other way but so does chroma on the accent:
  a mint bright enough to read on near-black is invisible on near-white, so each
  theme gets the green that carries at its own contrast. Measured against the
  surface — ink 14.9, dim 5.3, accent 4.9, danger 5.9 in light; all AA or better,
  and the border was darkened past its mirrored value so its 1.54 matches the dark
  theme's 1.53 rather than looking fainter. `wterm` follows the same tokens, and
  its red is overridden because the default is VS Code's, chosen against a dark
  editor and reading as decoration on paper.

  **The landing page was painted in tokens that no longer exist** — `text-accent`,
  `text-ink-dim`, `border-line`. `text-accent` resolved to shadcn's _hover fill_,
  which is one step off the surface in either theme, so every flag name on that
  page was near-invisible in dark too. Light mode is what made it obvious.

  The runner no longer opens with `react@18.2.0` in the spec list. A prefilled
  command makes the page a demo of itself: the first thing anybody does is run
  somebody else's command, and the control that matters most is the one they never
  touched. Run waits until there is something to bundle — a package, or a
  `--file` — and says so; copy is never blocked, because an incomplete command is
  still worth taking somewhere else to finish.

### Patch Changes

- 746c7c9: The artifact panel scrolls and filters once a run is longer than the screen.

  `per-spec` against a `package.json` writes one archive per dependency, so the
  panel was twenty-eight rows tall and pushed the terminal off the page. It now
  shows seven and scrolls, and gains a filter box at the same moment — the point
  where the list stops fitting is the point where finding one row in it becomes a
  task, and below that a search box over five visible things is furniture.

  Seven rows is measured rather than declared: one row is asked how tall it is and
  multiplied, because row height moves with the font, the browser's zoom and the
  width, and a constant that fits today shows six and a half rows the moment
  somebody presses Ctrl-+.

  `download all` and `clear` act on what is _shown_. Filtering to three of
  twenty-eight and then clearing all twenty-eight would be a button doing
  something other than what the screen says — and for `clear` that means deleting
  twenty-five files nobody asked about.

  Paths are shown as a shell shows them, with `~` for the home directory. Not only
  shorter: the panel filters on the path as displayed, and against the real one
  `use`, `home` and `user` each match every artifact under home — a filter that
  appears not to work, on text that is not on the screen. A path outside home is
  still shown in full, because that is the case where the prefix is the point.

- ac43dd3: The terminal's filesystem holds 2 GB, and says so in words when it runs out.

  `just-bash` defaults to 1 GiB and a real `--file package.json` run reaches it:
  `per-spec` writes one archive per root, so thirty dependencies means thirty
  archives, each holding its own closure. The closure itself is downloaded once
  and hard-linked — the in-memory filesystem shares the bytes — but the archives
  are new bytes and there is one per root.

  Doubled rather than removed. A ceiling produces an error naming the way out; no
  ceiling produces a tab whose allocator gives out, which is a page that vanishes
  having written nothing. This is the largest run that can still fail in words.

  And the words changed. What arrived was
  `ENOSPC: in-memory filesystem byte limit exceeded (1073741824 bytes)`, which is
  true and unusable — it names an implementation the page mentions nowhere else,
  and does not say that the same command with `--layout single` would have fitted.
  It now says that, and names running it locally as the other way out, because for
  a large enough manifest no flag makes it fit in a browser.

- Updated dependencies [746c7c9]
- Updated dependencies [ac43dd3]
- Updated dependencies [ac43dd3]
- Updated dependencies [ac43dd3]
- Updated dependencies [ac43dd3]
- Updated dependencies [77098bd]
- Updated dependencies [ac43dd3]
- Updated dependencies [ac43dd3]
- Updated dependencies [ac43dd3]
- Updated dependencies [ac43dd3]
  - @packall/core@0.2.0
  - @packall/cli@0.2.0
  - @packall/registry-npm@0.2.0
