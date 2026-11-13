---
"@packall/web": patch
---

`download --zip` writes its archive with Effect's `Zip`, still stored rather than deflated and still
off the page's main thread. A ZIP of 65,535 files or more is written with ZIP64 fields, where more
than 65,535 used to be refused, and each entry also carries an extended timestamp for its fixed
1980-01-01 time. A file whose name starts with a drive letter, such as `C:notes.txt`, can no longer
go into a ZIP: the download fails and says why.
