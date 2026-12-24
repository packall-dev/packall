# The Wedding storyboard

A comedy short for the release that adds PyPI. It runs 39.6 seconds at 1920×1080 and 30 frames a
second. npm drives, so that existing users see npm welcome PyPI aboard.

The dialogue and the end cards live in [`captions.vtt`](captions.vtt), which the renderer draws.
The shots live in [`shots.mjs`](shots.mjs) under the ids below.

| Shot          | Seconds   | Picture                                                                               | Caption                                                 | Sound cue                                                                  |
| ------------- | --------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------- |
| `aisle`       | 0–2.9     | The camera travels up the aisle to packall and npm at the altar                       | The wedding of packall and npm                          | Romantic theme starts, quiet guests                                        |
| `vows`        | 2.9–6     | The officiant reads. packall nods at 4.6                                              | Do you, Packall, promise to resolve npm's dependencies… | Theme swells. Officiant speaks 3–5.9                                       |
| `npm-dewy`    | 6–8.3     | npm gazes at packall                                                                  | …in sickness and in health…                             | Theme. Officiant speaks 6.1–8.2                                            |
| `packall-vow` | 8.3–10.6  | packall nods twice, eager                                                             | …online and offline…                                    | Theme. Officiant speaks 8.4–10.5                                           |
| `anyone`      | 10.6–13   | The officiant looks up, and at 12 checks the room                                     | If anyone objects…                                      | Theme thins to one held note                                               |
| `objection`   | 13–15.5   | The doors burst open at 13.25. PyPI jumps, lands at 13.7 and throws both arms up      | I OBJECT!                                               | Door slam at 13.25. Theme cuts out. Shout at 13.7                          |
| `uproar`      | 15.5–17.6 | The guests jump up one after another from 15.7 to 16.8                                |                                                         | Gasps, pews creak, voices overlap                                          |
| `nervous`     | 17.6–19.6 | packall sweats, looks both ways, then at npm at 18.4                                  |                                                         | Silence. One small gulp at 18.9                                            |
| `keys`        | 19.6–23   | A held beat. npm grins at 20.2, lifts the keys at 20.4 and puts shades on at 22.35    | You coming?                                             | Keys jingle from 20.4. npm speaks at 20.9                                  |
| `all-aboard`  | 23–27.2   | npm is at the wheel. packall lands at 24.25 and PyPI at 25.15. The guests run at 25.2 |                                                         | Upbeat theme starts at 23. Springs at 24.25 and 25.15, engine revs at 26.3 |
| `getaway`     | 27.2–30.4 | The car pulls away with `.tgz` and `.whl` parcels tied to the bumper                  |                                                         | Engine, tyres, clattering tins                                             |
| `windscreen`  | 30.4–33   | npm steers, packall and PyPI cheer, and the guests stay just out of reach             |                                                         | Theme at full level, crowd behind                                          |
| `sunset`      | 33–35.2   | The car heads for the sun under a "JUST PACKED" sign                                  |                                                         | Theme resolves, tins fade into the distance                                |
| `end-card`    | 35.2–37.7 | Text on the site's dark background                                                    | One tool. npm and PyPI.                                 | Final chord                                                                |
| `wordmark`    | 37.7–39.6 | The packall logo                                                                      | packall                                                 | Chord rings out                                                            |

## Rules for changes

- npm stays in the driver's seat, and only packall and PyPI ride with it.
- The guests carry no name, logo or project color. They hint that more ecosystems could follow and
  promise none of them.
- The end card reads "One tool. npm and PyPI."
- The cut must make sense with the sound off.
