# @packall/web

## 0.7.0

### Minor Changes

- 00fb905: Preview deployments show a banner that cannot be dismissed. It reads "Next preview" on `next` and "Branch preview" on other branches, and it shows the revision, a feedback link and a link to the stable site. Production can show one dated, dismissible announcement. None is configured yet. The terminal welcome reads "The Packall CLI runs in your browser" on every deployment, and on a preview the version line adds the channel and the short revision.

### Patch Changes

- b3ad990: The landing page and docs now share the runner's background colour in both light and dark themes.
- 6239fd4: The site links to the GitHub repository at github.com/packall-dev/packall. Bug, feature and docs feedback links open GitHub's issue forms, and the contact page sends vulnerability reports to the security policy.
- 86186b3: On a screen 512px tall or less, such as a phone held sideways, the runner's header, command and tabs scroll with the page, and the terminal fills the screen. On taller screens the runner is one window tall, so a preview banner or an announcement no longer adds a page scrollbar, and an expanded command on a narrow screen scrolls within its box. The landing page's navigation fits a 320px-wide screen.
- Updated dependencies [6239fd4]
  - @packall/cli@0.6.2
  - @packall/core@0.6.2
  - @packall/registry-npm@0.6.2

## 0.6.0

### Minor Changes

- 3ab0344: Publish `/sitemap.xml`, `/robots.txt` and `/llms.txt`, add About and Contact pages, and describe
  packall to search engines with SoftwareApplication structured data. `/llms.txt` links each package
  edition's own `llms.txt`, which lists that edition's pages, and an `llms-full.txt` beside it holds
  them all. Versioned docs pages now name their package and edition in the page title.
- caccf51: The home page and every docs page are available as Markdown, at the page's URL plus `.md`
  (`/index.md` for the home page) and at the same URL for a request whose `Accept` prefers
  `text/markdown`. Pages link the file as a `text/markdown` alternate, and docs pages have a Copy
  Markdown button. The Markdown opens with front matter that gives the page's canonical URL and the
  `llms.txt` that lists it. Every page sends `Vary: Accept`. A missing page still returns 404, with a
  Markdown body that links to the docs when Markdown is requested.

### Patch Changes

- ca4107d: A page in a package edition other than its latest release shows a banner that says which edition it
  is, or that `next` is unreleased, and links the same page in the latest release. The page's
  Markdown gives that link as `latest_url` in its front matter.
- faaf145: Install commands have a tab for each of npm, pnpm, yarn and bun, each in that tool's own form. The
  global install leaves out Yarn, which has no global install from version 2 on.
- faaf145: The output layouts guide draws the `dir` and `flat` layouts as file trees.
- faaf145: Docs pages ask whether they helped. Answers are counted in Umami with the page's path, and
  `/privacy` lists them.

## 0.5.0

### Minor Changes

- 347a422: Version package docs by release alongside `next` and per-package changelogs, while general guides
  stay under `/docs`. Search filters by version and shows breadcrumbs on results. Old doc links
  redirect.

### Patch Changes

- 13379a3: Stop browser runs once downloads pass half of the tab's 2.1 GB filesystem instead of failing at the
  end. Out-of-space errors now suggest narrowing `--platform`, splitting runs, or running locally with
  `npx` rather than `--layout single`.
- 6069b43: Submitting a package already in the Packages list now shows an accessible notice beside the input
  instead of ignoring it, and keeps the text in the field. A Clear packages button empties the list.
- 90e00be: Redesign the link preview images for the home page, runner and docs. Each now has its own layout and
  heading.
- cd166ef: Runner analytics now record a failure reason from a fixed list, whether a run read an attached file,
  and whether a download was separate files or a ZIP. The runner never sends error messages, file
  names or paths, and `/privacy` describes what it counts.
- Updated dependencies [f108bbc]
  - @packall/cli@0.6.1
  - @packall/core@0.6.1
  - @packall/registry-npm@0.6.1

## 0.4.3

### Patch Changes

- 0796c53: The site and the browser runner run on Effect 4.0.0. The API reference imports `Command` from
  `effect/cli`, and its generated pages show the Effect 4.0.0 types.
- Updated dependencies [0796c53]
  - @packall/cli@0.6.0
  - @packall/core@0.6.0
  - @packall/registry-npm@0.6.0

## 0.4.2

### Patch Changes

- 29ff199: Update TanStack Start to 1.168.60 for a security fix.

## 0.4.1

### Patch Changes

- e2596f8: Point the site's source links at the project's new home, `gitlab.com/yl-packall/packall`.
- Updated dependencies [e2596f8]
  - @packall/cli@0.5.6
  - @packall/core@0.5.6
  - @packall/registry-npm@0.5.6

## 0.4.0

### Minor Changes

- f1fb1ee: Count page views, runner runs and downloads, and add a privacy page that says what is sent.
  
  Page views record the path without its query or fragment, so a command in a `/run` link is
  never sent. A run records whether it succeeded and which `--layout` it asked for; help,
  the version and rejected command lines are not counted. A download records only that it
  happened. No cookies are set and nothing is written to browser storage. The footer links to
  `/privacy`, and the landing page now says it is the CLI that sends no telemetry.

## 0.3.7

### Patch Changes

- 7c1f5d3: Add links for reporting problems and giving feedback.
  
  Each docs page links to a new issue titled after the page. The runner header and the landing
  footer have a feedback link, and the troubleshooting page ends with a link to the bug template.
  An unexpected crash in the runner now prints a link for reporting it. The docs navigation shows
  the GitLab logo instead of the GitHub one.

## 0.3.6

### Patch Changes

- 9218889: The runner's artifact tree now shows a `⋯` on every row, so it is visible that a file or folder can be downloaded, renamed or deleted from there. A single tap on the `⋯` opens the menu on touch screens.

## 0.3.5

### Patch Changes

- 6c0afb7: Show the website and package changelogs in the docs, generated from their release histories.

## 0.3.4

### Patch Changes

- Updated dependencies [3e65851]
  - @packall/core@0.5.5
  - @packall/cli@0.5.5
  - @packall/registry-npm@0.5.5

## 0.3.3

### Patch Changes

- Updated dependencies [afbfc97]
- Updated dependencies [66ab904]
- Updated dependencies [e3fff4e]
  - @packall/cli@0.5.4
  - @packall/core@0.5.4
  - @packall/registry-npm@0.5.4

## 0.3.2

### Patch Changes

- e1d1857: Fill in what the "Bundle from a file" guide left out about lockfiles.
  
  The page now says how `--file` tells its three shapes apart, shows a lockfile passed to
  `--file` directly, notes that `--interactive` asks before pinning, and describes what happens
  when a lockfile found further up a monorepo does not cover the package.
- 766cbc0: Describe each package on the API reference with its published description.
  
  The `@packall/core`, `@packall/registry-npm` and `@packall/cli` pages now open with the same
  description the package carries on npm, so the two cannot disagree. The `node` pages are
  unchanged.
- 6ac97e5: Refresh the API reference with the packages' reworked type documentation.
  
  The reference pages are generated from each package's exports, so they now carry what those
  exports explain. On `@packall/core`, the `Archiver` tag says why packing is a service you
  provide, the `Registry` tag says that implementing its interface is all a new registry backend
  needs, and `tarballFileName` notes that the registry file name drops the scope. On
  `@packall/registry-npm`, `parsePackument` is documented for the first time, and `loadNpmrc` on
  the `node` page is shorter with the same precedence order. On `@packall/cli`, the progress
  renderer's ticker explains why the line redraws on a timer. Nothing else on the site changes.
- e0d456d: Show `--platform` repeated for more than one target.
  
  The "Versions and platforms" guide and the runner's link preview now repeat the flag. The guide
  still notes that a comma-separated list works.
- Updated dependencies [766cbc0]
- Updated dependencies [766cbc0]
- Updated dependencies [67ca946]
- Updated dependencies [67ca946]
- Updated dependencies [a784631]
- Updated dependencies [a784631]
- Updated dependencies [a784631]
- Updated dependencies [67ca946]
- Updated dependencies [67ca946]
  - @packall/core@0.5.3
  - @packall/registry-npm@0.5.3
  - @packall/cli@0.5.3

## 0.3.1

### Patch Changes

- c932699: Fix the footer's licence link and follow the repository to its new home.
  
  The link was built from a path shape the host answers only by redirecting, and every source
  link on the site pointed at the project's previous location.
- e241bdb: Keep the browser responsive while preparing large downloads and show their progress in a toast.
- Updated dependencies [c932699]
  - @packall/cli@0.5.2
  - @packall/core@0.5.2
  - @packall/registry-npm@0.5.2

## 0.3.0

### Minor Changes

- 285d8d9: Add link previews.
  
  A packall link now unfurls into a card wherever it is pasted. Three are drawn — the landing
  page, the runner, and the docs — each 1200×630, in the site's own palette, carrying the
  section, the headline, and the command that page is about. They are rendered by takumi as a
  build step, so they are regenerated rather than maintained.
  
  Every route carries the Open Graph and Twitter tags that point at them, absolute against the
  origin the deployment is served from: the production domain in production, the deployment's own
  URL in a preview, so a card under review shows the images being reviewed. WhatsApp, LinkedIn
  and X each drop a relative `og:image`, which is what makes the whole URL the point rather than
  a detail.

## 0.2.2

### Patch Changes

- e74019f: Report browser registry failures without guessing which response CORS hid.

  When `fetch` rejects without exposing an HTTP status, the browser runner now says that the
  response was unavailable and names the possible causes: the package may not exist, the
  registry may block the browser, or the network may be unavailable.

  Node keeps its detailed connection errors, and any environment that can read a 404 still
  reports `PackageNotFoundError`. The browser makes no second request to infer what happened.

- Updated dependencies [e74019f]
  - @packall/core@0.5.1
  - @packall/registry-npm@0.5.1
  - @packall/cli@0.5.1

## 0.2.1

### Patch Changes

- Let the runner's left rail be dragged wider.

  The artifact tree indents every level, so a bundle three directories deep runs out of
  column before it runs out of name. Twenty-one rem is the right default and not the right
  width for every run.

  Native `resize`, which needs an overflow other than `visible` to apply and already had
  one because the rail scrolls — so the change is the property and two bounds, rather than
  a drag implementation with pointer capture and a width in React state that would fight
  the one the browser sets. The canvas beside it is `flex-1` and takes what is left, and
  the terminal fits itself to the columns it now has.

## 0.2.0

### Minor Changes

- 5b0758e: Add `tar` to the browser terminal.

  Every bundle a run produces is a `.tgz`, and the page could write one without being able
  to open it. `just-bash` ships a `tar` that refuses to run in a browser, and the
  compression commands this terminal leaves out are left out because they are built on
  `node:zlib`.

  Nothing was missing but a command. `modern-tar` already packs every bundle on the way
  out, and gzip is `CompressionStream`, which a tab has had for years.

  ```bash
  tar -tzf react-19.2.8.tgz   # what a run actually put in the archive
  tar -xzf react-19.2.8.tgz   # unpack it, here
  tar -czf out.tgz src
  ```

  Gzip is detected from the file rather than declared with `-z`, which is accepted and
  ignored on read. Archives are packed with the fixed timestamps and ownership the bundle
  archiver uses, so the same tree twice is the same archive. Entries that would write
  outside the destination are refused rather than resolved.

- 52cb7d5: Show a run's artifacts as a file tree, and let a folder leave the page.

  The artifact panel is now a real tree (`@pierre/trees`) rather than a flat list of
  paths — a run writes a shape, and repeating its prefixes down a twenty-rem column was
  throwing that shape away. Rows are drawn as you would type them from the prompt, so the
  top level is what a run wrote rather than a `~` holding everything. Each row carries a
  menu, on right-click or its own button:

  - **Download.** A file leaves as itself; a folder leaves as one ZIP named after it,
    which is `download --zip <folder> <path>` and is now a legal thing to type. Without
    `--zip` a directory is still refused, because there is no archive to put it in.
  - **Rename.** The row edits in place and the panel issues `mv`, so the tree and the
    prompt beside it are two ways of asking for one thing.
  - **Delete.** `rm` for a file, `rm -r` for a folder — one short command whatever is
    under it. The root row is the exception: `~` is where artifacts are written rather
    than something a run wrote, so deleting it removes the entries in it and never the
    home directory.

  A run adds its files to the tree rather than rebuilding it, so folders you collapsed
  stay collapsed.

  Clearing the whole list composes the same way a folder row does — `rm -r` over the
  top-level entries, one short line rather than a `rm` carrying fifty-seven paths. Under a
  filter it names the files one by one, because the button says how many it will remove.

  The list now follows the _file_ rather than its path, so renaming a bundle — from the
  tree or by typing `mv` — keeps it in the panel instead of reading as a deletion. A
  summary file that was deleted is likewise dropped from the bulk ZIP rather than
  failing it.

### Patch Changes

- 5e13d59: Stop the theme shortcut firing while a file tree row is being renamed.

  The site toggles its theme on `d`, from a listener on `window` that skips the keystroke
  when the event's target is an input. That check is right and could not see this one: an
  event leaving a shadow root is retargeted, so to everything outside the page the
  keystroke came from `<file-tree-container>` rather than from the rename input inside it.
  Renaming a bundle to `bundle-dir` turned the lights on and off twice.

  The tree now holds a keystroke back when focus is in a text input of its own, asked of
  `shadowRoot.activeElement` rather than of the event. Fixed at the boundary that causes
  it, because the shortcut is not wrong and is not the only one — anything the page binds
  to a bare letter has the same problem with any shadow root.

- 7869dc4: Show a bundle's manifest and import guide in the artifacts panel.

  They were held out of the list on the grounds that only `--layout dir` and `--layout
flat` write them loose beside the tarballs, so counting them makes the same bundle
  report a different number of artifacts depending on how it was laid out. That is a fact
  about the layouts rather than a reason to hide a file: the panel was answering "what did
  that command make" with less than the command made, and `IMPORT.md` is the file somebody
  carrying a bundle across an air gap most needs to have brought with them.

  They are ordinary artifacts now — rows in the tree, downloadable and deletable on their
  own — which also retires the separate list each artifact carried so that bulk ZIPs could
  include them.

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
