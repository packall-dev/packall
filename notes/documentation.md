# Documentation

How the docs on the site are organised, what generates what, and the decisions that
are easy to undo by accident.

## The rest of `notes/`

Four documents, each answering one question. This is the whole of the project's permanent
documentation. At the repository root, `README.md` introduces the project, `CONTRIBUTING.md`,
`SECURITY.md` and `CODE_OF_CONDUCT.md` are for contributors, and everything else is tooling.

| Note                               | Answers                                                |
| ---------------------------------- | ------------------------------------------------------ |
| [requirements.md](requirements.md) | What must this do, and what must hold?                 |
| [decisions.md](decisions.md)       | What was settled, and what was the alternative?        |
| [traps.md](traps.md)               | What cost a day to find, and must not be rediscovered? |
| documentation.md                   | How are the docs organised, and what generates what?   |

## The four surfaces

| Surface       | Answers                          | Where                           |
| ------------- | -------------------------------- | ------------------------------- |
| Guides        | how and why to do something      | `content/docs/main/*`           |
| `/run`        | what it does when you run it     | the browser runner              |
| API reference | what is exposed programmatically | `content/docs/api/*/main/*`     |
| Changelog     | what changed in each release     | `content/docs/main/changelog/*` |

The first three follow **learn → try → integrate**. Their pages link in that direction:
a guide names the command, `/run` is where you can try one, and the API page shows the
same thing from code.

**Examples are not runnable, deliberately.** An earlier revision gave every example a
Run button that opened it in `/run`, with the link parsed back out of the command text so
the two could not drift. It was removed: the docs point at the runner, and the runner
takes a pasted command. `features/runner/parse.ts` and its test went with it — nothing
else needed a command-line reader.

## Nothing is stated twice

Three things are declared once and read everywhere. Each has a generator or a component
rather than a copy, because a second copy is the one that goes stale.

| Fact                                       | Source of truth                                | Read by                                                                   |
| ------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------- |
| The flag surface                           | `packages/cli/src/descriptors.ts`              | the parser, the runner's controls, and `<Flags>` on `/docs/reference/cli` |
| The public API                             | each package's barrel (`index.ts`)             | `scripts/api-reference.mjs` → `content/docs/api/*/main/**`                |
| A package's name, description and subpaths | its manifest: `name`, `description`, `exports` | `scripts/api-reference.mjs`, and npm                                      |
| Release history                            | each workspace's `CHANGELOG.md`                | `<include>` in `content/docs/main/changelog/*`                            |

A subpath's own page description has no manifest field, so the generator keeps those in a
small map and fails on a subpath the map does not cover. The generator reads source
rather than what `exports` points at, and finds a subpath's entry through the
`@packall/dev.src` condition tsdown writes beside each `default`. An export without that
condition, such as `./package.json`, is not a module and gets no page, and neither does an
executable such as `./bin`.

## Working API references are generated, and not committed

`scripts/api-reference.mjs` is turbo's `docs:gen` task, and `dev` and `build` both
depend on it, so the pages are always present and always current. It is a task rather
than a `&&` in front of the two scripts so that turbo knows it ran, what it read and what
it wrote — a second `dev` after a `build` skips it, and a changed TSDoc comment does not.
The working package folders are gitignored — committing them would keep a second copy of the source in step by
hand. `turbo run docs:gen` runs it alone.

**A package is a folder and its subpath exports sit inside it**, the way they sit inside
its `package.json`: `@packall/core/node` under `@packall/core` rather than beside it.
Nothing declares that. Fumadocs names a folder from its `index.mdx` and makes that page
the folder's own link, so the structure falls out of the file layout.

The authored overview is `content/docs/main/api.mdx`. The generator removes only each
package's `main/` folder; numbered API editions remain untouched.

## Changelog

`content/docs/main/changelog/` has one small MDX page per workspace. Fumadocs derives the
folder's navigation from those pages. Each uses `<include>` to read its `CHANGELOG.md`
during the build. Changesets owns those files, so a version bump reaches the docs without
a second copy of its notes. The included file starts with a package heading, so these
pages set `hidePageHeader: true` to avoid rendering another title and description.

## `meta.json` only where it buys something

Fumadocs derives the tree from the file layout: a folder with `index.mdx` is named from
that page and links to it, as the API reference does. Without an index, the changelog
folder groups its pages by name. What Fumadocs cannot derive is **order** — the default
is the index first, then pages alphabetically, then folders alphabetically.

Working guide navigation uses two ordering files:

| File                                 | Why                                                                                                                                             |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `content/docs/main/meta.json`        | Introduction → Getting started → Guides → Reference → Troubleshooting → API reference → Changelog. Alphabetically, Troubleshooting lands third. |
| `content/docs/main/guides/meta.json` | The guides are a progression, not a list. Alphabetically `ci` comes first, which is the last thing a new reader wants.                          |

`reference/` and the API folders have none, because alphabetical is already the order
they want. Adding one anywhere else should have a reason of the same kind.

## What the generator walks

- **The barrel is the public API.** The generator walks each package's `index.ts` exports
  rather than the source tree, so a module that is merely reachable does not appear. The
  barrel does not say so about itself: it is a rule of the repository, recorded in
  [requirements.md](requirements.md) § NFR-3, not a line of prose per package.
- **It uses the TypeScript already installed** (`typescript/unstable/sync`, TS 7's own
  API) rather than a second toolchain. See below for why not `@effect/docgen`.

## `@effect/docgen`, evaluated and not adopted

It is the obvious candidate and it does not fit yet:

- It requires `@since` on **every** public export and errors otherwise. There are none
  in this repo, so adopting it means tagging ~150 exports first.
- It peer-depends on `typescript@^5`; this repo is on TypeScript 7.
- Its markdown layout is the Effect website's, and would need converting to Fumadocs
  MDX regardless.

What it is genuinely better at is **type-checking `@example` blocks**, which is what
makes "every example compiles" a fact rather than a hope. There is one `@example` in the
repo today (`core/src/registry.ts`), so there is nothing yet for it to check.

The sequence, if it is wanted: add `@since` across the public API, write `@example`
blocks worth checking, then run docgen in CI as the checker. That is a change to
`packages/*`, not to the site, and it is not part of the docs work.

## Prerendering

Two things in `vite.config.ts` are load-bearing and read as arbitrary:

- **`crawlLinks` needs a link to follow.** Automatic discovery skips parameterised
  routes, and the docs are one catch-all, so the crawler finds them by following the
  navigation from `/`.
- **The prerender `filter` drops query strings and fragments.** A fragment names a place
  on a page, not a page, and the crawler reads each as one to render. It mattered most
  for `/run`, where the query _is_ the command: rendering those wrote whichever came last
  into the static HTML, so a visitor arriving with no query was served somebody else's
  command until hydration corrected it. The docs no longer link into `/run?…`, but the
  guard is what makes that safe rather than lucky.

## Search

A static index rather than a route: `/api/search` answers with the whole index and the
querying happens in the browser, so a purely static host does not ship a dead search box.
It is named in `prerender.pages` because nothing links to it and the crawler would never
find it. The index includes every edition and is fetched once when the dialog first opens.
Generated API references supply most of its text. As editions accumulate, consider excluding
or truncating API text in the indexer if transfer size becomes a problem; edition tags filter
results, not the download. Measure from a real `vite build`; `vite dev` recomputes the index
per request.

**The client wiring is on a deprecation path, knowingly.** `staticGET()` is first-class,
but `RootProvider`'s `search={{ options: { type: "static" } }}` is marked `@deprecated` in
`DefaultSearchDialogProps`, and `ClientPreset` says to pass `client: staticClient(…)`
instead. There is no middle option — `DefaultSearchDialog` takes no `client` prop, so the
alternative is supplying a whole `SearchDialog` built on
`useDocsSearch({ client: staticClient() })` and owning its markup as Fumadocs' own moves
on. The deprecated prop does the recommended thing internally, lazily:

```js
if (type === "static")
	client = use(import("fumadocs-core/search/client/orama-static")).staticClient({
		from: api,
		locale,
		tag,
	});
```

So it is one line now against a contained component swap later, rather than a custom
dialog maintained from today. Revisit when the prop is actually removed.

## Versioned editions

The first release preserves main at `ebbd347eff1c9f3157cc23dca7ec7c9dc9403f1d`, before
this setup or its web version bump. Guides and CLI reference share edition `0.6.0`, the
CLI manifest version. API editions use each package's own manifest version independently.
`content/docs/0.6.0/versions.json` records that association. It is also the explicit stable
mapping used by legacy `/docs` and `/docs/api/<package>` links, including subpaths.

Fumadocs 16.15.5 supports typed roots. Guide edition folders are siblings with
`root: "release"`; each package's API editions have `root: "package-version"` beneath
that package. Each package folder is itself a `root: true` boundary, so Fumadocs
collects version choices only inside the selected package. Without that boundary, it
recursively groups equally typed versions from every package. The built-in selectors project
the current page to the same relative path in the selected edition, falling back to its index. No custom version selector is needed.
`main` is the working edition. There is no `next` content in this setup.

Released MDX is committed. Its changelog includes have been expanded, its `<Flags>`
components rendered to static markup, and its API pages captured from the pre-setup
generator. Working guides still read live descriptors and changelogs. Historical pages
must never import current descriptors or include current changelogs. The fidelity test
hashes the frozen files; update that baseline only to correct an audited snapshot error. Numbered snapshots are excluded
from routine formatting, like the source changelogs, so formatter updates cannot rewrite them.

Internal MDX anchors and cards resolve within the current working or released edition.
Explicitly versioned links remain versioned. Search uses the current guide edition or
package API edition as its tag, so another edition cannot replace the requested results.
The build enumerates every MDX page and its stable legacy aliases for prerendering;
link crawling alone cannot guarantee that an older edition remains reachable.

### Preparing another release

1. Finish the source and documentation changes and run `docs:gen`. Keep the existing
   released folders untouched. Apply the normal changeset and version commit workflow.
2. Copy the working guide edition into the new CLI version folder. Expand every changelog
   include from that release's checkout and materialize every Flags group from that release's
   descriptors. Keep the original descriptions, defaults, choices and dependencies.
3. Copy each generated package `main/` into its manifest version folder if that version
   does not exist. If it exists, compare the bytes and investigate any difference rather
   than overwriting it. Set numbered roots' titles to their versions and keep their root types.
4. Write that guide edition's `versions.json` from the package manifests. Qualify its internal
   guide links with the guide edition and API links with the recorded package versions.
   Point stable resolution at the new manifest only when that release becomes stable.
5. Add fidelity hashes for the new files. Run verify, docs generation and a production build;
   run `pnpm --filter @packall/web run docs:check` to check every edition in static output
   and query the built search index with edition filters. Check legacy aliases too.

### Populating next after this setup

This work is held until the main MR merges, main's release job succeeds, and main has been
synced into next. Branch from that synced next, then populate `content/docs/next/` from
next's actual guides, CLI descriptors and changelogs. Generate APIs from next's source into
its own working folders. Add the `next` root and link/search context alongside `main`.
Do not copy main's working docs into next as a substitute for next's content, or add a
version commit on next. Follow the existing ecosystems release policy for freezing its
first stable edition. The main MR is usable without this later step.

## Analytics deployments

Umami loads only when Vercel identifies a deployment, `VERCEL_GIT_COMMIT_REF` is exactly
`main` or `next`, and `VITE_UMAMI_WEBSITE_ID` is nonempty. Environment names do not grant
permission: a production deployment of a feature branch is still denied. Both automatic
pageviews and custom events use this gate. Tags are `main` and `next`, independent of the
production/preview label. Query strings and fragments remain excluded from tracker URLs.
