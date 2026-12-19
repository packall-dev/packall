# Traps

Bugs that were expensive to find and would be expensive to find again. Each one is here
because the symptom pointed somewhere other than the cause — that is the filter, not
severity.

Most have a one-line echo at the call site they belong to. This is where the full account
lives, so the comment beside the code can stay short.

For what the tool must do, see [requirements.md](requirements.md); for what was settled and
why, see [decisions.md](decisions.md).

---

## The engine

### Flattening a scope produced the same silent bug twice

**Once inside the archive, once in the archive's own name.** Both times the result was a
bundle short a package, reported as complete.

_In the archive._ In a tar file list a leading `@` means "splice in the entries of that
archive" — a GNU convention `node-tar` implements by stripping the `@` and looking for what
remains. Every scoped package is a top-level entry starting with `@`, so this landed in one
of two ways:

- `@oxc-project` became `oxc-project`, which exists nowhere, and the run died with an
  `ENOENT` naming a path absent from the staging tree — impossible to diagnose from the
  message.
- `@esbuild` became `esbuild`, which _does_ exist: the unscoped package of the same name
  sitting right beside it. **No error at all**, and every scoped tarball missing from an
  archive that reported success. `esbuild@0.21.5` bundled to 36 KB instead of 8.3 MB — the
  manifest listed three packages, the tarball held one.

The second is the dangerous one. It produces a bundle that passes every check the tool makes
and then fails to install behind the firewall, which is the one place it cannot be re-run.
And since native bindings ship as scoped packages, it hit precisely what this tool exists to
bundle. `streamTar` now walks the tree itself and hands the encoder each path, so no
file-list convention applies, and the scoped-package tests stay for any writer that
replaces it.

_In the name._ `@a/b` became `a-b`, so `@something/somewhat` and `something-somewhat` at one
version were both `something-somewhat-1.0.0.tgz` — two different packages, one path. The
second landed on the first, and the run reported two artifacts for the one file that
survived. The `@` now stays in the archive name, which rules the collision out by
construction; it does not rule out _every_ collision, because `@a/b-c` and `@a-b/c` still
meet, so the run also refuses before downloading, naming both specs.

**When touching archive naming, assume a collision exists until a test says otherwise.**
Nothing in the suite packed a scoped package when the first of these shipped.

### A wheel's name is part of its contents

The scope fix above works because npm reads the package inside a tarball. pip reads the
interpreter, ABI and platform from the filename. Keep that name even in `flat`. PEP 503
folds runs of dots, underscores and hyphens to a hyphen and lowercases the project for
lookup. A wheel for `charset-normalizer` can begin `charset_normalizer-`. Never derive one
path component by rewriting the other.

### A correct lookup can still stage the wrong package

npm and PyPI both published `requests` at 0.2.0, 0.2.1, 0.2.2 and 0.3.0. A bare
`name@version` key can therefore return the other registry's cached answer or overwrite
its staged bytes. And `pypi` and `simple` are themselves npm names. Putting only the
non-default ecosystem in a subdirectory leaves that directory open to a collision.

### A source archive can need more downloads

pip may need the PEP 517 backend before it can even ask for build dependencies. Reading
the project's build requirements and reporting a kept sdist's requirements are different
operations. A dry run can download a whole sdist for the latter.

### A pin list cannot recover missing edges

An edgeless lock can tell us every version to carry. It cannot say which roots need
which transitive pins. Each entry becomes a root. Test offline installs against the
combined tree before treating an individual archive as self-contained.

### The archive described the filesystem it was packed from, not its contents

**One package's path held another package's bytes, in an archive that reported success.**
Found by the conformance suite, on Windows, in roughly one run in seven:

```
react@18.2.0.tgz aliases entries:
  Link loose-envify/-/loose-envify-1.4.0.tgz -> js-tokens/-/js-tokens-4.0.0.tgz
```

Three facts met. The staging tree is built with hard links, so every file packed has two.
node-tar takes `dev:ino` as a file's identity and, for a file with more than one link, writes
a hardlink entry pointing at the first path it saw carrying that key. And Windows reports the
_same_ `ino` for different files — two distinct files both answering
`1646939323:19140298419888080`, in 4 of 60 attempts.

So the second package became a link to the first, and extraction gave it the wrong tarball.
Every check the tool makes passed: the manifest listed both packages with their true
integrity, because integrity is recorded from the packument and verified at download, long
before packing. Like the `@` convention above, it fails where it cannot be re-run.

The archiver now writes every file whole: `streamTar` reads each through `FileSystem` and
never writes a link entry. Nothing is lost: one archive holds one file per package, so an
alias in it could never be true. Linux inode numbers are unique, which is why CI never showed this — **a packing
defect can be platform-specific, so reproduce it where it was reported before believing a
green pipeline.**

### A root is a _spec_, not a package, and `per-spec` counts roots

`react`, `react@latest` and `react@19.2.8` are three roots and one package. Each got its own
archive — the same bytes under the same name written over itself — so the run reported three
artifacts and three times the size for one file. It reached further than the summary: the
duplication ratio that decides whether to _ask_ about the layout counted them too, so the
tool offered to deduplicate a bundle whose duplication it had invented.

Roots are now deduplicated by name and resolved version, at the roots only; the packages
inside an archive were already deduplicated by resolution.

Two roots at one version can still differ beneath it: a lockfile pins `tslib@2.6.0` under its
`alpha@1.2.3`, and the spec `alpha@1.2.3` beside it resolves `tslib@^2` to 2.8.1. Their one
archive holds both closures. Keeping only the first root's would leave the other short a
dependency, in an archive that reported success.

**This and the collision above pull opposite ways and are a pair:** dedupe what resolves to
the same package, refuse what merely spells the same file. Keying the first on the archive
_name_ would have quietly merged the second.

### `tarballUrl` had a same-host short-circuit that skipped the case the flag exists for

With `--rewrite-tarball-host` on, it returned the registry's URL unchanged if that URL shared
an _origin_ with the configured registry. But same host with a different path — Artifactory
handing back `/npm-remote-cache/…` when you configured `/npm-remote/` — is exactly what
somebody turns the flag on to fix, and it was the one case the check silently skipped.

The test that should have caught it was self-contradictory: titled "leaves a URL alone when
it already points at the registry" while asserting a rewritten URL. It could never pass, and
it never said anything useful either way.

The rule is now total, with no special cases. **Rewriting off** uses the registry's URL
verbatim; **rewriting on** derives the URL from the configured registry and the package's own
identity, ignoring what the registry returned. Rewriting is idempotent, so an already-
canonical URL maps to itself, and a malformed one cannot break anything because it is never
read.

### The progress renderer threw away the first frame of every phase

`lastFrameAt` started at `0`, so the throttle check `now - lastFrameAt < frameIntervalMs`
suppressed the first draw whenever the clock read below the interval. In production this was
masked — `Date.now()` is enormous next to `0`, so the very first draw got through — but the
state was never reset between phases, so a phase starting within one frame interval of the
previous frame silently lost its opening frame. Under an injected test clock it failed
outright, which is how it surfaced.

Now `Number.NEGATIVE_INFINITY`, and reset on every `PhaseStarted`.

### `formatError` stuttered

The prefix is derived from the error's `_tag`, and `OutputError`'s message already opens by
naming itself: `Output: Output error at /path: …`. It now skips a prefix the message already
leads with.

---

## Networking and timeouts

### A Simple API mirror need not have PyPI's per-version endpoint

Use the project page. HTML and JSON share a file decoder. Resolve HTML links against the
first base URL or the final response URL after redirects. Decode the URL basename, take
the hash from the fragment and preserve Python requirements, yanks and sidecar attributes.
Reject unknown major versions. A missing project, an empty project and an unreadable
response are different outcomes. Only a missing package allows opt-in registry fallback.
A timeout or a 401 treated as a miss could send every private name to a public registry.

Try compatible wheels first, then other wheels and finally sdists. Share pending metadata
reads by ecosystem, registry, manifest and file URL. Forget failures so a later request can
try again. Use the first readable answer. An unknown answer records why the next file
was tried. Propagate integrity failures.

- Prefer a PEP 658 sidecar (`core-metadata` or `dist-info-metadata`). Verify advertised
  hashes before reading it or a whole sdist. A partial wheel cannot be checked against
  the whole file's digest.
- Otherwise read the wheel's ZIP tail, central directory and `METADATA` by range. A host
  may ignore the range. ZIP64 is unsupported. Bound extracted metadata to 16 MiB and
  strip terminal controls from untrusted diagnostics.
- Read `PKG-INFO` from supported tar or ZIP sdists. PEP 643 needs metadata 2.2 or later
  within 2.x and a static `Requires-Dist`. An absent or unsupported metadata version,
  including a login page masquerading as metadata, cannot establish a dependency list.

### A range that works on Node can fail in a tab

The public PyPI project and file hosts allow cross-origin reads. The file host accepts
`Range` and exposes `Content-Range`. Neither allows a scripted `User-Agent`. The browser
transport strips it. A suffix longer than the wheel can yield 416 without CORS headers,
which looks like a network failure. Cap the 65,557-byte ZIP tail at the known size.

Simple HTML never gives sizes. Probe with `bytes=0-0`, using the total in `Content-Range`
or a full response's `Content-Length`. Cache misses too. A hidden header can leave a size
unknown and a short wheel unreadable. npm hides the range total from a page, so the runner
uses bounds there. See [the size threshold](decisions.md#the-size-threshold).

### `Effect.race` waits out a losing failure, which made every error take the full timeout

`withTimeout` raced the request against `Effect.sleep`. But `race` settles on the first
_success_: when a fiber fails, it waits for the other one. So a failing request did not
report until the timeout sleep finished, and a mistyped package name — a plain 404, detected
in milliseconds — took the better part of a minute to surface, against a documented claim of
"fails in milliseconds instead of twelve seconds".

`Effect.raceFirst` settles on the first fiber to complete either way and interrupts the
loser. That 404 now reports in about as long as process startup takes.

### An unreachable host kept the process alive after it had already reported

The one that matters most, because it is the original complaint about the tool this replaces.
**Interrupting an Effect does not close a socket still mid-handshake**, and undici's default
connect timeout is 10s. Against a blackholed host the run printed "registry unreachable" on
schedule and then _sat there_, the pending socket keeping Node's event loop alive —
indistinguishable from a hang.

The dispatcher now gets an explicit connect timeout. It is bounded by the _preflight_ ceiling
rather than by `--timeout`, because sizing connect off a generous request timeout is actively
harmful: the first attempt at this tied connect to `--timeout` and made the **default** case
worse than undici's own behaviour, because an unanswered SYN then held the loop open for the
full default.

### The request timeout has only ever bounded silence, not transfer

Worth stating because the opposite was written down once and believed. `withTimeout` wraps
`get`, which ends at the response _head_; `response.json` and `response.arrayBuffer` are read
after it returns, outside the ceiling. A large tarball over a slow link was never at risk from
it.

### One ceiling, not two

Connect, preflight and each request share one number. A separate, shorter preflight ceiling
was worth having only while the request ceiling was generously sized; once `--timeout` came
down, the second number bought a couple of seconds and cost a number that a progress line had
to count towards while `--help` documented a different one. The `min` against the caller's
value is what keeps a tightened `--timeout` tightening everything, and a raised one from
turning a missing network into a long wait.

The default case is slightly slower than the two-ceiling version and no longer silent while
it waits: the progress line animates and counts `checking the registry  3s / 10s`, which is
the half of "it looks like it hangs" that a shorter timeout was never going to fix.

### The npm registry's CORS policy differs by endpoint and status

`registry.npmjs.org/` answers 200 without `access-control-allow-origin`, so a browser cannot
use the root as a preflight check. `/-/ping` is closed too, which is why
`Transport.canProbeRoot` exists and `run.ts` passes it through as `skipPreflight`.

Package paths are not uniformly open either. A scoped packument's 200 sends `*`, but its 404
does not. Browser `fetch` therefore rejects both that hidden 404 and a dead network with the
same bare `TypeError`. Another endpoint cannot safely settle the question: `/<package>/latest`
tests a dist-tag, not package existence, and may fail for a package that exists.

The browser transport marks rejected requests as opaque. The registry reports the ambiguity
without guessing a status; Node keeps the detailed connection error, and any readable HTTP
response still follows the ordinary status handling.

### Nothing followed a redirect, and the mock that "verified" GitLab never sent one

Reported from a real GitLab instance after 0.3.0 shipped: the public registry worked, a
package in the project registry failed with `Unexpected response … HTTP 302`. GitLab serves
tarballs held in object storage as a 302, and **neither Effect's `HttpClient` nor undici
follows a redirect unless asked** — `HttpClient.followRedirects` is opt-in and was never
called. The 302 fell through to the catch-all status branch, correctly unretried, because
the registry had answered perfectly well and we were the ones not listening.

It must be Effect's implementation rather than a hand-rolled loop: it drops `authorization`
when the redirect crosses origins. Forwarding it would send the registry token to Google or
AWS _and_ fail, because a pre-signed URL rejects a request carrying a second authentication
mechanism.

**The reason this shipped is the more useful half.** A mock had been written to verify the
GitLab shapes — path encoding, the nerf dart, the 404 root — and it served the tarball
inline. Every URL shape was checked and the one behaviour that breaks was never exercised,
which is worse than not testing it, because it produced the word "verified". When a mock
stands in for a service, list what the real one does that the mock does not.

### `request.url` is not the URL that gets sent

Found while writing the regression test above, which failed in a way that looked like the
redirect losing the pre-signed grant. It was not: a query string lives in `urlParams`, and
the transport composes it with `url` at send time. `HttpClient.make` hands the resolved URL
to its callback as the **second argument** — that is what a real client sends, and what a
fake must key on. Keying on `request.url` drops the query silently, and for storage URLs the
credential _is_ the query.

### `npm_config_registry` outranks `--npmrc`, and package managers export it

Found while verifying the tool against a GitLab-shaped registry. The run was invoked through
`pnpm run cli`, and reported `Package "@acme/thing" was not found on https://registry.npmjs.org/`
— against an `.npmrc` naming a different registry, passed explicitly on the command line.

`npm run` and `pnpm run` **export `npm_config_registry`** into the scripts they start, and
`load.ts` unshifts the environment to the front of the precedence chain. So a run from inside
a package script takes the package manager's registry and ignores the file it was pointed at.
Running the binary directly worked immediately.

Not a bug — it is npm's own ordering, where the environment beats every config file and
`--npmrc` names a file. It is here because the symptom is the same one a broken network
produces, and the `.npmrc` under suspicion is correct, so the investigation starts in the
wrong place. A bare `--registry` outranks the environment and settles it.

Worth remembering when reproducing _any_ registry problem: `pnpm run cli` is not a faithful
stand-in for the installed binary, on exactly the axis registry problems live on.

### "Transport error" was the wrapper's message, and the reason was two `cause` links down

Reported from an airgapped network: a registry `npm install` could reach failed here with
`Cannot reach registry …: Transport error …`, followed by advice to check the network, the
VPN and the proxy — all three of which were fine.

Two faults, and the second is why the first was expensive. `describeTransport` took
`cause.message`, which on Effect's `HttpClientError` is the formatted
`Transport error (GET https://…)`. Every fact worth having —
`UNABLE_TO_GET_ISSUER_CERT_LOCALLY` — was further down the chain, and the outermost message
is the one thing in it that says nothing. It now walks to the innermost cause (following
`AggregateError`, since a host with several addresses fails once per address) and reports
its `code` and message.

The fault underneath: **`strict-ssl` was parsed and ignored.** It sat in the `.npmrc` map
with the registry URL that was being honoured two lines away. `RegistryUnreachableError`
took a fixed closing line of advice, so the one failure where "check your VPN" is actively
misleading got exactly that; the backend now chooses the hint from the description, so the
two cannot disagree about which failure this was.

### Effect's `HttpClient` propagates trace context by default

`traceparent` and `b3` are not CORS-safelisted, so their presence turns every plain `GET` into
a **preflighted** one — and npm does not answer the `OPTIONS`. The symptom is a bare "Failed
to fetch" pointing nowhere near the cause, and the same request without those two headers
succeeds, which makes it look like a transport fault rather than a tracer one. Fixed with
`HttpClient.TracerPropagationEnabled` set to false in the browser layer.

---

## The browser shell

### `@wterm/just-bash`'s `BashShell` runs every line twice

To track the working directory it execs the line, then execs it again with output discarded
so it can read `pwd`. For `ls` that is invisible; for `packall` it would resolve, download and
write every artifact twice.

**It re-execs because `Bash.exec` does not keep the working directory.** It runs against a
_copy_ of its state and never writes back, so `cd` is invisible to the next call and
`getCwd()` answers with wherever the shell started. Believing the opposite cost a terminal
where `cd` silently did nothing: no error, no change, `pwd` still at `/home/user`.

The new directory _is_ returned, as `PWD` in the result's environment, because it is an
ordinary variable. So the session keeps `cwd` itself and reads it back from there — one
variable rather than a second run of the command. A line that _bails_ needs `PWD` passed in as
well, or a syntax error teleports the shell home.

### A command that is registered but cannot run is worse than one that is absent

`just-bash` offers `gzip`, `gunzip` and `zcat` by default and implements them on `node:zlib`,
so in a browser they throw when reached — which reads as a broken page rather than as a
missing feature. The shell registers an allow-list instead; see `BASH_COMMANDS`.

### `effect/Path`'s posix `resolve` is not browser-safe

It guards for `process.cwd` and then assigns the still-`undefined` result and reads `.length`
off it, so any relative path throws in a browser. The browser layer supplies the shell's `cwd`
instead. `relative` calls the base implementation of `resolve` internally, so the layer
also resolves both arguments against the shell directory first. Without that step, a
bundle with the default `--out .` finishes writing and then throws in the summary.
A test running under Node needs to hide `process.cwd` to reproduce it.

### `Flag.File` stats as well as checking existence

An in-memory filesystem implementing only `exists` reports the file missing, for the wrong
reason.

### tar entries are top-level _names_, not files

`topLevelEntries` hands over the contents of the staging directory, and `streamTar` walks the
directories among them. A writer that does not walk them reads a directory as a file; the
symptom is `EISDIR` from the first scoped package.

### `run()` swallowed failures

The CLI reports its own errors, but a failure _before_ the handler — a bad flag, a missing
`--file` — is the framework failing, and `catchCause(() => void)` discarded it. The symptom
was a run that produced no output whatsoever, which is the least debuggable failure there is.

### `ProgressRenderer`'s default ticker was Node-only

A genuine bug in the CLI rather than in the browser wiring. `setInterval(...).unref()` throws
in a browser _after_ the interval is registered, so the repaint timer outlived the exception
that killed the run: a spinner animating forever over a dead command, with the elapsed clock
sailing past its own ceiling. Fixed at the source with a capability check, since that module
is documented as platform-neutral and the one Node-ism in it was hiding in a default.

### `--help` prints through `Console`, not `Stdio`

`Stdio` carries the _arguments_; the help renderer calls `Console.log`, which in a browser
goes to devtools where nobody watching the page will see it. The browser provides a `Console`
with `log` and `error` redirected.

---

## Input files

`Pipfile.lock` is JSON and can reach npm's `package.json` reader. A PyPI hint on a
recognition failure cannot correct a file already accepted as npm. Select the ecosystem
before inspecting the contents. A requirements comment starts at the beginning of a line
or after whitespace. Cutting at the first `#` loses `#sha256=` in a direct reference.
Splitting a spec at `=` would likewise corrupt a version constraint.

Keep own keys such as `__proto__` when building version maps. Versions beyond 15 significant
digits in a public numeric component cannot safely be ordered as JavaScript numbers.
Only literal `===` can select them or other unreadable versions, within its restricted
alphabet of letters, digits and `.!+_*-`.

## The CLI's own output

### `--help` is printed and then _re-thrown_

`Command.runWith` renders the help through `Console.log` and fails with the same `ShowHelp`
value so the caller can choose an exit code. Pretty-printing that cause as well puts a
**second** copy of the help on screen. `CliError.isCliError` is the test; a `ShowHelp` with no
errors exits 0, and any other parser error exits 2.

### Effect prints a bad flag's help on stdout

Effect's default presenter writes the help with `Console.log` and the `ERROR` block after a bad
flag with `Console.error`. Left that way, `packall --nonsense > out.txt` puts the whole help in
the file and leaves only the complaint on screen. `layerPresenter` writes both with
`Console.error`, help first, and formats them with stderr's color setting: stdout's would put
escape codes in a redirected log. Only a requested `--help` or `--version` reaches
`Console.log`.

### Ctrl-C at a prompt arrives as a key

Node's raw mode sends Ctrl-C as a key instead of a signal. NodeTerminal ends its key
queue on Ctrl-C, Ctrl-D, standalone Escape or EOF. The browser terminal ends its queue on
the same keys except Escape, which starts the sequence that leaves the terminal. Arrow keys arrive as one decoded sequence.

`Prompt.run` reports an ended queue as `QuitError`. Taking a default on that path once
silently picked the first of several lockfiles. Only a submitted answer can choose one.
The built-in wizard catches `QuitError` and reports success, so the command observes the
exit of the scoped input reader before the wizard handles it. A terminal defect, such as
failure to acquire the keyboard, still fails the run.

### `UserInput.input` must be absent for a key that is not a character

Prompts that take text append it verbatim, so a named key carrying its own bytes types them
into the answer — `\u001b[A` in a filename is what that looks like. `readline` is laxer here;
the table is not.

### A prompt abandoned with Ctrl-C leaves its last frame on the screen

Effect's prompt loop restores the cursor without clearing the frame. Start the message
about closed input on a new line so it does not run into the last question.

---

## The terminal

### The progress line stair-steps if `columns` is wrong, and the scrollbar makes it wrong

The renderer pads its line to exactly `columns - 1`, so being even one too high wraps every
frame — and `\r\u001b[2K` clears one row, leaving the wrapped remainder behind, so each tick
adds a row instead of replacing one. Two separate causes:

- a cached column count. Read the terminal's width at the moment the command starts rather
  than caching an `onResize`.
- **the scrollbar appearing mid-run.** It is 17px, which at this font is _exactly two
  columns_ — precisely the headroom the line has. So the moment enough output arrived for it
  to appear, the screen narrowed under a line still being drawn at the old width.
  `scrollbar-gutter: stable` reserves the space up front.

Making the terminal wider does not help either one: the line always fills `columns - 1`, so a
wider screen has exactly the same headroom.

### One rounding error caused two different visible bugs, and both looked like `wterm` being broken

`wterm` follows its own output by pinning to `floor(maxScroll / rowHeight) * rowHeight`, and
`maxScroll` reduces to `contentHeight - visibleHeight` — so when the visible area is not a
whole number of rows, that pin lands `maxScroll % rowHeight` above the bottom. With `wterm`'s
own 12px padding and 17px rows the remainder was **7px**, which produced:

- **the screen shaking on every keystroke** — a keystroke is a write, a write re-pins, and
  each re-pin moved the view by those 7px; and
- **following stopping after the first burst** — it asks `maxScroll - scrollTop < 5` to
  decide whether it is still at the bottom, and had just left a 7px gap itself. Three
  identical bursts left gaps of 7px, 1367px, 1367px, and it never recovered.

Setting the padding so the visible area is a whole number of rows takes the remainder to zero
and both disappear. Computed from a measured row rather than hard-coded, because the row
height moves with the browser zoom.

**Everything else about `wterm`'s scrolling is right**, including leaving you alone when you
have scrolled up. An earlier `MutationObserver` that corrected the scroll position was deleted
once the remainder was gone — correcting the sub-row snap was itself the shake for one
revision.

### `@wterm/dom/css` is required, not decorative

wterm renders each cell as a `span`; its stylesheet is what makes those spans a monospaced
grid with preserved whitespace. Without it the terminal inherits the page font, every run of
spaces collapses, _and_ the column count it derives by measuring a probe row is wrong — so
aligned help output arrives ragged and wrapped in the wrong places. Three symptoms, one
missing import. Its palette is CSS variables on `.wterm`, which is also how the theme reaches
it.

### A bare `\n` stair-steps in a terminal

It moves the cursor down and leaves the column where it was. The CLI writes Unix line endings
because it writes to a stream a TTY driver fixes up on its behalf; in a browser nothing does,
so the writer pairs them with a carriage return.

### `\u001b[2J` is the wrong reset

It wipes the visible screen and leaves the scrollback, so the previous run stays one scroll
away and the terminal quietly accumulates every command anybody pressed. `RIS` (`\u001bc`)
starts over — while scrollback _within_ a run stays scrollable, which is the point of having a
real terminal.

### `autoResize` needs a bounded element

Left to grow with its content it derives a row count from the output it has already printed,
then grows again — a terminal 2,570px tall on a 512px screen.

### A prompt in the browser died on `process`, and only in a production build

`packall react --interactive` in a tab resolved its spec and then stopped with
`ReferenceError: process is not defined` — pointing squarely at the resolver, which had just
succeeded, and at the `Tty` service, which had been built precisely so nothing above it
reads `process`.

Neither was it. Effect's prompts choose between unicode and ASCII figures by reading
`process.platform` themselves, in an `Effect.sync`, with no `typeof` guard — and there is
nothing to put in front of it: `Prompt.Environment` is `FileSystem | Path | Terminal`, and
the figures are not an option on the prompt. Every prompt renderer yields that value, so the
first question the CLI asks is the first thing to touch it. `--interactive` reaches
`choosePlatforms` immediately after the resolution, which is what put the crash right on top
of the packages having just been counted.

**The dev server hides it.** Something in it leaves a `{ env: … }` behind on `globalThis`,
so `process.platform` is `undefined` and the prompt draws happily. Only the production
bundle has no `process` at all — and a bare identifier that does not exist is a
`ReferenceError`, not the `TypeError` an undefined binding would give. Reproducing it means
`delete globalThis.process`, not `globalThis.process = undefined`; the two failures have
different messages and only one of them is this one.

Fixed at the service, not in the bundler. `Tty.platform` is what the host calls itself, and
each host layer calls `announcePlatform` as it is built: Node finds the answer already
there, a browser gets an object with that one property and nothing more. A `define` in
`vite.config.ts` silences it too, and was rejected — it puts the answer where no reader of
`@packall/host` would look, and it is per-bundle, so the next embedder inherits the bug.

While looking: `currentPlatform` in `@packall/core` read `process` from the _main_ entry,
which the browser runner imports. Nothing called it, so it never fired. It lives behind
`@packall/core/node` now.

### `wterm` already gets click-to-focus right, and an `onClick` breaks it

It focuses only when the selection is collapsed, which is what keeps a drag across the output
selectable; focusing unconditionally ends the drag and clears it, so copying an error out of
the terminal silently stops working. Ctrl-C with a selection is passed through to the browser
for the same reason.

---

## The page

### A Tailwind colour that does not exist fails silently; one that exists but is wrong fails worse

The landing page was written against `text-ink-dim` and `border-line`, which are not tokens
here — those simply do nothing, and the text inherits. But `text-accent` _is_ a token:
shadcn's **hover fill**, one step off the surface by definition. So every flag name on that
page was drawn a shade away from the background it sat on, in both themes, for as long as the
page had existed.

Nobody saw it in dark, because near-black on black looks like a gap; light mode is what made
it obvious. **Prefer the `terminal-*` roles this repo declares, and treat a bare `text-accent`
as a bug.** A colour used in `@theme inline` must be declared there — one existing only as a
raw variable for `.wterm` fails the same silent way.

### `form.reset(values)` needs `keepDefaultValues`, or clearing silently half-works

The specs emptied and not one flag moved. Passing values to `reset` also rewrites the form's
defaults; `useForm` then calls `form.update(options)` on the very next render with the options
object the component passes, which still names the values the link opened with, and `update`'s
whole job is to notice changed defaults on an untouched form — so it put all 28 back.

### A tooltip on something measured must not remount the thing it measured

The command line ellipsises, and the tooltip carrying the full text exists only while it is
actually cut short. Swapping the _trigger_ in and out on that flag — the obvious way to write
it — cannot work: it remounts the element, the observer fires on the node that just left the
DOM at zero width, and the answer flips straight back to "not clipped". Only the tooltip's
**content** is conditional.

### A disabled button cannot say why it is disabled

`disabled:pointer-events-none` is in shadcn's button and is correct there, but it takes the
cursor and the tooltip with it — so the control that most needs to explain itself is the one
that cannot. Run is wrapped in a `span` that carries the tooltip trigger, which still receives
hover while the button inside it does not. If a tooltip on a disabled control stops appearing,
this wrapper is what went missing.

### Three things about a router owning the URL, all of which read as bugs elsewhere

- A changed search is a navigation and a navigation is an arrival, so the page scrolled to the
  top every time a control moved. `resetScroll: false`.
- The router's search _writer_ cannot spell this URL: one value per key, so `spec` cannot
  repeat, and it escapes the four characters a package spec is made of. Its _parser_ is kept,
  because repeated keys already arrive as a list.
- What that parser adds is a guess at the type from the spelling, which the search schema
  undoes. The flags are the authority on what their own parameters mean.

### `crawlLinks` renders a fragment and a query as pages of their own

For `/run` — where the query _is_ the command — that meant whichever was crawled last got
written into the static HTML, and a visitor arriving with no query was served somebody else's
command until hydration corrected it. The prerender `filter` drops both.

### The page could be scrolled sideways, which was nobody's intention

`main` is `mx-auto max-w-5xl` in a column flex body, and a flex item with an `auto` cross-axis
margin does not stretch — so it sized itself to its content, and a long enough command widened
the document. `w-full` is load-bearing.

### The artifact filter matches the path as _displayed_

Paths are shown as a shell shows them, `~` for home, and that is not cosmetic: against the
real path, `use`, `home` and `user` each match every artifact under home — a filter that
appears broken, on text that is not on the screen.

---

## Toolchain

### The shim hides the command name on Windows

Two bin names pointing to one script give `process.argv[1]` the same value under Windows
shims. Use separate entry files so help, errors, receipts and reruns use the invoked name.

### Ecosystem implementations depend on method variance

The router stores heterogeneous implementations as `Ecosystem`. A method accepting its
own metadata type is assignable because TypeScript checks method parameters bivariantly.
Changing methods to function-valued properties breaks that assignment. Route a package
and its edges back to their originating implementation.

### `tsconfig.base.json` is plain JSON, without comments

Every `tsdown.config.ts` and `vitest.config.ts` imports it to read the `@packall/dev.src`
condition. A comment in it makes tsdown's config loader fail with "a known Node.js bug", which
it is not: the JSON import cannot parse the comment.

### tsdown writes `exports` and `bin` in the packages' `package.json`

`build` regenerates both from `tsdown.config.ts`, so a hand edit to either lasts until the
next build. In the workspace each export resolves to `src` under `@packall/dev.src` and to
`dist` otherwise; `publishConfig` carries the `dist`-only form that gets published.

With `devExports` on, tsdown points each workspace `bin` at its entry in `src/node/bins/` and puts
`dist/bin/<command>.js` in `publishConfig.bin`. Node cannot run the source one: the `.js`
specifiers do not reach the `.ts` files. Run the built command as
`node ./packages/cli/dist/bin/packall.js`, or through `pnpm run cli`.

### Vitest reads the source condition from `ssr.resolve.conditions`

The tests run in Vitest's node environment, which resolves through the SSR settings. The same
list under top-level `resolve.conditions` is silently ignored there: the tests import `dist`,
pass against the last build, and fail only once `dist` is missing. Setting the list also
replaces Vite's server defaults, which is why each `vitest.config.ts` restates them.

### Relative imports use `.js` specifiers, not `.ts`

They were written `./errors.ts`, matching Effect v4's own source style. That requires
`allowImportingTsExtensions` _and_ `rewriteRelativeImportExtensions` for declaration emit to
produce resolvable output. `./errors.js` is the plain NodeNext convention: it needs no flags,
`tsc` emits `.d.ts` that resolves as-is, and rolldown and Vite both map `.js` → `.ts`
natively.

### A type error in a test file is invisible to the test run

vitest strips types rather than checking them, so `pnpm check` can be failing while
`pnpm test` passes. Run both.

### A multi-branch `flatMap` callback infers as a union of `Effect` types

A response handler that fails with `PackageNotFoundError`, `AuthenticationError` or
`RegistryResponseError` depending on status, and succeeds otherwise, infers as
`Effect<never, PackageNotFoundError> | Effect<never, AuthenticationError> | …` — a union of
_Effect types_ rather than one Effect with a union in its error channel. TypeScript then
unifies against the first member and reports a mismatch far from the cause; an `unknown`
turning up in an otherwise well-typed `Effect` is the same inference collapsing downstream.

**A multi-branch callback that fails with more than one error class needs its return type
named.** Annotating it collapses the branches.

### A nested `.oxlintrc.json` replaces the root config for its subtree

It does not merge. A config dropped in a directory to suppress one rule silently switched off
`no-console`, `no-explicit-any` and every other root rule for that whole directory — caught
only by probing with a deliberate violation. **Always `extends` the root, and always probe
afterwards.**

And `extends` carries `rules` and `overrides` but **not `plugins`**: a config that extends
the root must restate the root's plugin list, or it falls back to oxlint's defaults and
silently loses whatever the root added. The two lists have to be kept equal by hand, so check
whenever a plugin is added. Because overrides do carry down, one for a path inside a subtree
with its own config belongs in that config, not the root's.

`oxlint-disable-next-line` does not suppress `react-hooks/exhaustive-deps`; a block
`/* oxlint-disable … */` … `/* oxlint-enable … */` does. If you use one, verify it re-enables
by breaking something after it on purpose.

### `pnpm fmt` sorts imports, and a module doc comment can ride along

A doc comment sitting directly above an import that is not the first one after sorting gets
**carried down with it**, landing in the middle of the import block. Put the doc at the top
followed by a blank line, then run `pnpm exec oxfmt <path>` on the file and look at the
result.

### `vite build` resolves the config twice, and the second time `command` is `"serve"`

`defineConfig(({ command }) => …)` is not a reliable way to ask whether this is a build. A
`pnpm build` in `apps/web` calls the factory **twice in the same process** — once with
`command: "build"`, then again with `command: "serve"` for the prerender pass. Both carry
`mode: "production"`.

It surfaced as a production build shipping a development-tinted favicon: env.style's own Vite
default is `command === "serve" ? "development" : "production"`, so the second resolution
built a plugin that believed it was serving and wrote `public/__envstyle/icon.png` in blue.
The `<head>` was right and the file beside it was wrong, which is why it read as an env.style
bug rather than a Vite one.

**Use `mode`, not `command`, for anything that means "which environment is this".** It is
`development` for `vite dev` and `production` for both passes of a build, which is the
distinction actually wanted. `vite.config.ts` is the worked example.

Two things nearby that are not this bug and should not be mistaken for it. `vite preview`
also resolves with `command: "serve"` — it is a local check, and nothing depends on telling
it apart. And once `VERCEL_ENV` is set, nitro switches to the Vercel preset and writes
`.vercel/output/static/` instead of `.output/public/` — so a local run of
`VERCEL_ENV=preview pnpm exec vite build` leaves its output somewhere else entirely. That run
still skips turbo, which is the next trap.

### A variable the web build reads has to be listed in `apps/web/turbo.json`

Turbo runs in strict env mode, and it infers this app as Nitro rather than Vite, so `VITE_*`
variables are not passed through on their own. A variable missing from the build task's `env`
is removed from the build's environment and left out of its cache key. Vercel builds through
turbo, so a variable set in the dashboard is simply `undefined` in the build — no error, and
no warning.

It surfaced as site analytics that never sent anything: `VITE_UMAMI_WEBSITE_ID` was set for
Preview, the preview built without it, and the tracker's script never rendered. The deployment
tag read from `VERCEL_GIT_COMMIT_REF` would have said `preview:local` on every preview for the
same reason.

**Test the preview path through turbo**:
`VERCEL_ENV=preview … pnpm exec turbo run build --filter=@packall/web --force`, not
`vite build`, which reads the whole environment and so cannot see the bug.
`turbo run build --dry=json` lists what the task receives under
`environmentVariables.configured`.

### A cached web build deployed nothing on Vercel

**Deployments failed with `No Output Directory named "dist" found`, some of the time, and
redeploying without the cache always fixed it.** Vercel deploys from `.vercel/output/` when a
build leaves one, and otherwise looks for the Output Directory, `dist`, which this app never
writes. Nitro's Vercel preset writes `.vercel/output/`, but it was not among the `build`
outputs in `apps/web/turbo.json`. A Turborepo cache hit restored the declared outputs and
nothing else, so the directory never appeared. A hit needs an unchanged web build on the same
branch, so it was a push touching only notes or tests that failed.

**Everything the deployment reads has to be a declared output.** That is `.vercel/output/**`
today; a preset or adapter that writes somewhere new needs its directory added in the same
change.

---

## Open

**Intermittent `Z_STREAM_ERROR`** from node-tar under a parallel `turbo run check test`,
roughly one run in three, as an unhandled rejection outside the tests. Every test passes; the
noise is the problem. Recorded in full under [requirements.md](requirements.md)'s _Known
gaps_, including what has already been ruled out — start from what is different about the
parallel run rather than from the archiver.
