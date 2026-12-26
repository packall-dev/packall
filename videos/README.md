# Films

Announcement shorts for packall. Three.js draws each frame from its number, and Chrome encodes the
frames to an MP4. This directory is outside the pnpm workspace. No package or site build uses it,
and CI does not render it.

| Film                                                                  | Length | About                                   | Thumbnail |
| --------------------------------------------------------------------- | ------ | --------------------------------------- | --------- |
| [The Wedding](the-wedding/storyboard.md)                              | 39.6 s | npm welcomes PyPI aboard                | 14.6 s    |
| [Across the air gap](across-the-air-gap/storyboard.md)                | 30 s   | One bundle installs offline             | 16.1 s    |
| [npm finally has company](npm-finally-has-company/storyboard.md)      | 16.5 s | npm waits for a second ecosystem        | 11.2 s    |
| [One bundle, two ecosystems](one-bundle-two-ecosystems/storyboard.md) | 52 s   | A project packed for an offline machine | 21 s      |

## Render a film

You need Google Chrome and Node.

```bash
cd videos
pnpm install --ignore-workspace
pnpm run render the-wedding
```

That writes `out/the-wedding/the-wedding.mp4`, which Git ignores. It takes about a minute on a
laptop with integrated graphics. While you work on a shot, save single frames and a contact sheet
instead:

```bash
pnpm run render the-wedding --stills 14.6,21.4,28.7
```

`--out DIR` writes somewhere else. Each film's `thumbnail.jpg` is the still at the
second in the table.

## Change a film

Each film has its own directory:

| File            | Holds                                                              |
| --------------- | ------------------------------------------------------------------ |
| `storyboard.md` | The shots, their timing and the sound cues                         |
| `captions.vtt`  | Every caption and end card with its times. The renderer draws them |
| `shots.mjs`     | The shots in order: camera, acting and staging                     |
| `film.mjs`      | Builds the scene and lights each shot                              |

`src/` holds what the films share: the characters, the caption styles, the
terminal and the renderer.

Every pose is a function of time. Use `random` and `wander` from `src/math.mjs` for variation:
`Math.random()` would give a different film on each render.

## Credits and permissions

- The characters, sets, animation and scripts are original to this repository and carry its MIT
  license. The films contain no footage, stock art or generated images.
- npm and PyPI appear by name because packall supports them. The characters do not use either
  project's logo, and neither project endorses the films.
- [Fredoka](https://github.com/hafontia/Fredoka-One) and
  [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) are under the SIL Open Font
  License 1.1.
- [Three.js](https://threejs.org) is MIT, [Mediabunny](https://mediabunny.dev) is MPL-2.0 and
  [Playwright](https://playwright.dev) is Apache-2.0. All three run only while a film renders.
- The films have no audio track. When a mix is made, add the source and permission of its music,
  speech and effects here.
