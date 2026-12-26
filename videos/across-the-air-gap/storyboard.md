# Across the air gap storyboard

A silent demonstration of one mixed bundle. It runs 30 seconds at 1920×1080 and 30 frames a second.

The captions live in [`captions.vtt`](captions.vtt) and the shots in [`shots.mjs`](shots.mjs).

| Shot           | Seconds   | Picture                                                                                             | Caption                                                                 |
| -------------- | --------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `two-machines` | 0–3.7     | Two computers on two floating islands. npm and PyPI feed the left one. The right one's cable is cut | This machine can reach npm and PyPI. This one has no network.           |
| `empty-caches` | 3.7–7.7   | The isolated screen: `curl` fails and both caches are empty                                         | How do you install dependencies over here?                              |
| `pack`         | 7.7–14.7  | The connected screen: packall writes the bundle, then `find` lists its files                        | Bundle both on the connected machine. One directory holds npm and PyPI. |
| `carry`        | 14.7–18.5 | packall jumps the gap with a drive marked `mixed/`                                                  | Carry it across on approved media.                                      |
| `install`      | 18.5–24.1 | The isolated screen: npm, then pip, install from the bundle                                         | Install both from the bundle.                                           |
| `run`          | 24.1–27.2 | The project builds a page with both packages. The camera pulls back to a small celebration          | Run the project. Still no network.                                      |
| `end-card`     | 27.2–30   | Text on the site's dark background                                                                  | Packed online. Installed across the air gap.                            |

## What is real

Every command and every line of output comes from [`session.json`](session.json), which
[`record.mjs`](record.mjs) writes. Do not edit the recording by hand.

- packall runs from this repository's `packages/cli` build against npmjs and PyPI.
- The isolated machine is a simulation, and the film says so on each of its screens and on the end
  card. Its commands run in a Linux network namespace whose only interface is a loopback that is
  down. Its home directory starts empty, so the npm and pip caches do too.
- The transfer is a directory copy on one computer.
- The film shortens the waits. The recording replaces the temporary directory's path with nothing.

To record again, build the CLI and run the recorder on Linux or in WSL. It needs unprivileged user
namespaces, Node, npm, pip and Python 3.12.

```bash
pnpm run build --filter=@packall/cli
node videos/across-the-air-gap/record.mjs
```

A new recording can print a different number of lines. The times in `film.mjs` say when each
command starts, so watch the terminal shots again afterwards.
