---
"@packall/web": minor
---

The runner's terminal runs `npmb` as its own command: `npmb --help` and its errors print `npmb`,
and it has no `--ecosystem` flag. A counted run records which command it was, `packall`, `npmb` or
`pypib`, and the privacy page says so. When an `npmb` run runs out of room in the tab, the
guidance gives the local command as `npx --package @packall/npm npmb …`.
