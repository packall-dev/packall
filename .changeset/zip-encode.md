---
"@packall/web": patch
---

`download --zip` writes its archive with Effect's `Zip`, still stored rather than deflated and still
off the page's main thread. A ZIP of more than 65,535 files is written with ZIP64 fields where it
used to be refused, each entry also carries an extended timestamp for its fixed 1980-01-01 time,
and a path the writer refuses now fails the download with the reason.
