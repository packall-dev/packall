# Documentation

## Versioned editions

Documentation versions belong to packages, never to the site as a whole. The current
matching package versions are coincidental and must not be used to couple their docs.

- `/docs` holds the unversioned general docs: the introduction, getting started, the guides
  and troubleshooting. They describe the workflow the command and the browser runner share,
  are edited in place, and are never captured into a package edition. The sidebar lists them
  above a "Packages" separator, under which each package's name opens its default edition and
  expands to one link per version. The layout derives these from the package folders, so no
  separate package list is maintained. General docs have no package edition and search their own
  `general` context.
- A package scope shows both native dropdowns and a "General docs" link back to `/docs`. Its
  sidebar holds what changes with that package's version: an overview, reference, integration,
  "API reference" and "Changelog". Labels name the section, not the package, because the
  package dropdown already names it.
- `/docs/cli/<semver>/` owns the flag reference, JSON output and the command's integration API.
- `/docs/core/<semver>/` owns the engine API and integration guidance.
- `/docs/registry-npm/<semver>/` owns npm backend APIs and its history.
- `/docs/web/<semver>/` owns website release history.

Each package's default, edition list and recorded cross-package links are declared independently
in `apps/web/content/package-editions.json`. Edition keys are exact released semvers. The only
permitted temporary working edition is `next`; none is populated by this main MR. There are no
`main` editions or aliases. Updating CLI's default or adding a CLI edition must not change core's
default, available versions, history, or recorded dependency links.

Fumadocs folders have nested typed roots: package folders use `root: "package"`, and their
edition folders use `root: "version"`. Each package has an index so native Fumadocs emits the
outer package dropdown. Its URL resolves to that package's default. The inner dropdown lists
only that package's editions and preserves the relative page when switching versions.

The page-tree transformer removes file-path projection references from package roots only,
after construction. Otherwise native projection would silently copy a coincidentally equal
version into another package. Version roots keep their references and native page projection.
Both dropdowns are rendered by Fumadocs, without a custom selector.

## Links, search and static output

`content/legacy-docs.json` explicitly assigns each supported old path to its owning package
and page. Unqualified old paths use that package's default. Old package-qualified API paths redirect to the exact relocated package snapshot. The
unreleased global and main edition paths are removed. Queries and fragments survive redirects.

For an entry with fragment-specific ownership, HTTP renders its generic fallback without
redirecting the legacy pathname. After hydration the browser resolves its full URL, including
the fragment, before navigating to the owning package. This avoids losing the section's
ownership when a static request cannot send its fragment to the server.

Inside a package edition, an unqualified link to the same package keeps the current edition.
A cross-package link uses the target version recorded in the source edition's `links` map,
or the target package's own default if no association is recorded. It never copies the source
semver. Explicit semver URLs remain exact. Frozen snapshots qualify their links at capture time.

Search tags are `<package>/<edition>`; general pages use `general`. All editions share a static
index fetched once on first search. Results filter by the selected package edition; transfer size
still grows with history. `/api/search`, every MDX page, package defaults and legacy aliases are
explicitly prerendered. Queries and fragments are excluded from prerender crawling.

`pnpm --filter @packall/web run docs:check` checks static pages, legacy aliases, internal docs
links, both native dropdowns, and real queries against every package edition in the built index.
Run it after `pnpm run build --filter=@packall/web`.

## Nothing is stated twice

Flags come from `packages/cli/src/descriptors.ts`, APIs from package barrels, names and source
versions from manifests, and changelogs from Changesets. Semver snapshots deliberately record
those facts at release time instead of reading today's source.

`docs:gen` validates manifests and subpath descriptions for all packages. For each package
with a `next` catalog entry and authored `next/meta.json` and `next/index.mdx`, it regenerates
`content/docs/<package>/next/api/` through TypeScript 7's type checker. Those API directories
alone are gitignored. Authored next pages, root metadata and catalog entries are committed.
A new subpath needs a description in `scripts/api-reference.mjs`; unknown subpaths fail.
Generation runs on each invocation rather than restoring generated next files from cache.
Run it again after changing public source or TSDoc during a development session.

On this main MR no next edition is configured or populated. Generation validates exports and
writes zero pages; production serves committed semver snapshots. It creates no candidate tree
or main edition. After main merge, release success and approved main-to-next sync, populate
each affected package's next root from that branch's actual content and add its next catalog
entry. Generation then becomes active only for those packages. Deployment branch detection
does not activate it.

## Historical fidelity

Semver editions are committed and immutable. Flags are static rendered markup and includes
are expanded. Numbered folders are excluded from routine formatting to avoid rewriting history.

The first snapshots preserve main at `ebbd347eff1c9f3157cc23dca7ec7c9dc9403f1d`, before setup
or the web version bump. CLI/core/registry-npm were each 0.6.0 and web was 0.4.3. They were
relocated into their owning package roots. The fidelity fixture retains original paths/digests
and content digests that normalize documentation URLs only, so relocation cannot hide changed
prose, flags, signatures or release notes. The recorded predecessor commit permits audit of the
URL migration. The original mixed integration page is partitioned between core and CLI; the
fidelity test reconstructs it in order before checking its digest. Navigation metadata is separate from historical content.
A page's frontmatter title is its sidebar label, so the digest leaves it out. The introduction,
getting started, guides and troubleshooting became general docs and left the fixture; the
recorded predecessor commit still holds their originals.

## Releasing one package's complete next edition

1. Finish that package's source and next guides. Follow CONTRIBUTING's changeset/version commit
   rules; the package's own bumped manifest supplies the target exact semver.
2. Run `pnpm exec turbo run docs:gen --filter=@packall/web` in the release checkout to refresh
   configured next APIs. Pin the releasing package's next `links` map to exact released editions
   of other packages it documents. Cross-package next links cannot become historical dependencies.
3. Run `pnpm --filter @packall/web exec tsx scripts/capture-docs.tsx <package>`. It copies that
   package's complete next tree, generated APIs and assets included, to its manifest semver.
   It expands includes, renders Flags from that checkout, qualifies links, records file digests,
   and sets only this package's default. It refuses to overwrite an existing edition.
4. Next remains configured and editable, with its live includes/Flags and API generation target.
   Continue development there. No other package's catalog or history changes; releasing CLI does
   not manufacture a matching core edition.
5. Run verify, zero-warning lint, generation, production build and docs:check. Review and commit
   the snapshot and catalog change. Snapshot digests detect later drift.

## Next is held

After approved main merge, main release success and main-to-next sync, a separate next-branch
change may populate each affected package's `next` edition from that branch's actual content.
Each package gets its own `next` catalog entry, recorded cross-package links and version root.
Do not copy main's docs into next as a substitute for next source, or create main editions.
Do not create a version commit on next; follow the existing ecosystems release policy when
cutting its release branch. Capture into a semver happens in that release checkout.

## Analytics

Docs edition names do not control analytics. Umami requires an actual Vercel deployment,
`VERCEL_GIT_COMMIT_REF` exactly `main` or `next`, and a nonempty website ID. Script loading and
custom events share the gate. Tags distinguish main and next. URL queries and fragments remain
excluded; feature previews and local runs send no pageviews or events.

## Repository notes

`requirements.md` defines requirements; `decisions.md` records settled choices; `traps.md` records
costly bugs; this document owns documentation generation and edition workflow. API source doc
comments are consumer contracts and never point to notes. The barrel defines the public API.
`@effect/docgen` is not used: it requires pervasive @since tags and a TypeScript 5 peer dependency,
while this project uses TypeScript 7. Type-checking future @example blocks can be evaluated separately.
