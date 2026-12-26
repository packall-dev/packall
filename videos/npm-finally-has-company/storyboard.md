# npm finally has company storyboard

A caption-first gag about a lonely npm. It runs 16.5 seconds at 1920×1080 and 30 frames a second.

The captions live in [`captions.vtt`](captions.vtt) and the shots in [`shots.mjs`](shots.mjs).

| Shot       | Seconds   | Picture                                                                               | Caption                                             | Sound cue                                              |
| ---------- | --------- | ------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------ |
| `swing`    | 0–3.2     | npm sways on one of two swings, and at 1.4 looks at the empty one                     | npm waiting for another ecosystem to join Packall   | Slow lonely theme, wind, a creak near 0.8, 2.4         |
| `pool`     | 3.2–5.4   | npm sits in a swim ring at the bottom of an empty pool and paddles                    | Still waiting…                                      | Theme with a large, hollow echo                        |
| `window`   | 5.4–9.5   | Rain on the glass. A notification drops in at 7.5. npm looks up at 7.65, grins at 8.6 | Any day now. Then, on screen, "PyPI joined Packall" | Rain. Ping at 7.5 cuts the theme. Rain alone until 9.5 |
| `together` | 9.5–13.5  | npm, PyPI and "your plugin" bob from side to side together on a dance floor           | "your plugin" is an example                         | Dance theme hits at 9.5: 120 beats a minute, 8 beats   |
| `end-card` | 13.5–16.5 | Text on the site's dark background                                                    | Room for one more? packall.vercel.app/docs/plugin   | Last beat at 13.5 rings out. Soft pop at 14.3          |

## Rules for changes

- The bobs land every half second from 9.5. Music at another tempo needs a new `BEAT` in `set.mjs`.
- "your plugin" stays see-through with a dashed outline, and the label saying it is an example stays
  on screen. No real ecosystem takes its place.
- The staging is original. It copies no person, film or footage.
- The notification says that PyPI support is experimental. Remove that line when it no longer is.
- Publish only after `packall.vercel.app/docs/plugin` opens the plugin guide.
