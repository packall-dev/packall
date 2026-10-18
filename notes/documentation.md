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

### Working documents, which are temporary by design

A feature large enough to need designing before it is built gets a pair of notes named for
it — `<feature>-spec.md`, the design, and `<feature>-plan.md`, which says where each piece of
that design lands in the permanent notes above and in what order the work ships.

**A pair is deleted once its fold is done.** They are scaffolding. Left behind, they become a
second description of decisions that now live in `requirements.md`, `decisions.md` and
`traps.md` — the duplication this file exists to prevent, with the added trap that the
scaffolding reads as current.

A plan is therefore the checklist for its own deletion: when everything it lists has been
written into the permanent notes, both files go. Whatever pairs exist are visible in the
directory, which is a better place to look than a list here that goes stale the moment one
is folded in.

## The four surfaces

| Surface       | Answers                          | Where                      |
| ------------- | -------------------------------- | -------------------------- |
| Guides        | how and why to do something      | `content/docs/*`           |
| `/run`        | what it does when you run it     | the browser runner         |
| API reference | what is exposed programmatically | `content/docs/api/*`       |
| Changelog     | what changed in each release     | `content/docs/changelog/*` |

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
| The flag surface                           | `packages/cli-core/src/descriptors.ts`         | the parser, the runner's controls, and `<Flags>` on `/docs/reference/cli` |
| The public API                             | each package's barrel (`index.ts`)             | `scripts/api-reference.mjs` → `content/docs/api/**`                       |
| A package's name, description and subpaths | its manifest: `name`, `description`, `exports` | `scripts/api-reference.mjs`, and npm                                      |
| Release history                            | each workspace's `CHANGELOG.md`                | `<include>` in `content/docs/changelog/*`                                 |

A subpath's own page description has no manifest field, so the generator keeps those in a
small map and fails on a subpath the map does not cover. The generator reads source
rather than what `exports` points at, and finds a subpath's entry through the
`@packall/dev.src` condition tsdown writes beside each `default`. An export without that
condition, such as `./package.json`, is not a module and gets no page, and neither does an
executable such as `./bin`.

## The API reference is generated, and not committed

`scripts/api-reference.mjs` is turbo's `docs:gen` task, and `dev` and `build` both
depend on it, so the pages are always present and always current. It is a task rather
than a `&&` in front of the two scripts so that turbo knows it ran, what it read and what
it wrote — a second `dev` after a `build` skips it, and a changed TSDoc comment does not.
They are gitignored — committing them would keep a second copy of the source in step by
hand. `turbo run docs:gen` runs it alone.

**A package is a folder and its subpath exports sit inside it**, the way they sit inside
its `package.json`: `@packall/core/node` under `@packall/core` rather than beside it.
Nothing declares that. Fumadocs names a folder from its `index.mdx` and makes that page
the folder's own link, so the structure falls out of the file layout.

`content/docs/api/index.mdx` is the one authored file in there, and the generator removes
only the package folders around it.

## Changelog

`content/docs/changelog/` has one small MDX page per workspace. Fumadocs derives the
folder's navigation from those pages. Each uses `<include>` to read its `CHANGELOG.md`
during the build. Changesets owns those files, so a version bump reaches the docs without
a second copy of its notes. The included file starts with a package heading, so these
pages set `hidePageHeader: true` to avoid rendering another title and description.

## `meta.json` only where it buys something

Fumadocs derives the tree from the file layout: a folder with `index.mdx` is named from
that page and links to it, as the API reference does. Without an index, the changelog
folder groups its pages by name. What Fumadocs cannot derive is **order** — the default
is the index first, then pages alphabetically, then folders alphabetically.

So there are exactly two, and both exist only for order:

| File                            | Why                                                                                                                                             |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `content/docs/meta.json`        | Introduction → Getting started → Guides → Reference → Troubleshooting → API reference → Changelog. Alphabetically, Troubleshooting lands third. |
| `content/docs/guides/meta.json` | The guides are a progression, not a list. Alphabetically `ci` comes first, which is the last thing a new reader wants.                          |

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
find it. The index is close to a megabyte uncompressed and a fifth of that gzipped, fetched
once when the dialog first opens — and **roughly two-thirds of the indexed text is the
generated API reference**, outweighing every authored page put together, because every
export's name, signature and TSDoc is searchable text. The lever, if it ever needs one, is
excluding or truncating the generated reference in the indexer rather than anything about
the authored pages. Re-measure from a real `vite build`; `vite dev` recomputes the index per
request, which looks like a slow static index and is not.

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
