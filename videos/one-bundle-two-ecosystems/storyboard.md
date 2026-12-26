# One bundle, two ecosystems storyboard

A captioned walkthrough: a developer prepares a JavaScript and Python project for a machine with no
network. It runs 52 seconds at 1920×1080 and 30 frames a second.

The captions live in [`captions.vtt`](captions.vtt) and the shots in [`shots.mjs`](shots.mjs).

| Shot       | Seconds   | Picture                                                                                                  | Caption                                                                                                                               |
| ---------- | --------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `project`  | 0–7.4     | npm, packall and PyPI beside a big screen, which then shows both dependency files                        | This project uses npm and PyPI packages. It has to install where there is no network.                                                 |
| `pack`     | 7.4–18    | packall reads both files and writes the bundle, then `find` lists what it wrote                          | One command reads both dependency files. Packall adds what those packages need, too. The npm tarball and the Python wheels are ready. |
| `crate`    | 18–22     | npm throws one parcel into a crate marked `mixed/` and PyPI throws two. They land at 19.1, 19.6 and 20.1 | One bundle holds both ecosystems.                                                                                                     |
| `manifest` | 22–29.4   | The manifest, with names and files marked first and reasons second                                       | The manifest lists every package and its files. It also says why each one is there.                                                   |
| `host`     | 29.4–38.4 | A host's source, with npm's and PyPI's plugins marked first and the team's second                        | npm and PyPI are plugins. Your team can register one for another ecosystem.                                                           |
| `route`    | 38.4–43.4 | The host routes three packages to three plugins                                                          | The host sends each package to its plugin.                                                                                            |
| `join`     | 43.4–47.4 | A see-through plugin hops in beside the others and lands at 44.5                                         | Add the ecosystem your team needs.                                                                                                    |
| `end-card` | 47.4–52   | Text on the site's dark background                                                                       | One bundle. Two ecosystems. packall.vercel.app/docs/getting-started                                                                   |

The captions work as the script for a spoken narration. Each one leaves time to read it aloud.

## What is real

The commands, their output and the manifest come from [`session.json`](session.json), which
[`record.mjs`](record.mjs) writes. Do not edit the recording by hand.

- packall runs from this repository's `packages/cli` build against npmjs and PyPI. The film shortens
  the waits.
- The manifest is an excerpt, and `…` marks the fields it leaves out.
- The source on screen is [`host/host.mjs`](host/host.mjs), and `route.mjs` runs it.
- `acme` is an example. Its plugin can receive a package but not bundle one, and the film says it is
  not real.

To record again, build every package and run the recorder. It needs Node and Bash.

```bash
pnpm run build:packages
node videos/one-bundle-two-ecosystems/record.mjs
```

Publish the film only after `@packall/host` is on npm, because it invites people to use it.
