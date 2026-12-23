---
"@packall/web": patch
---

`download --zip` in the runner can write an archive of 65,535 files or more. It refuses a file whose
name starts with a drive letter, such as `C:notes.txt`, and says why.
