---
"@packall/cli": patch
"@packall/pypi": patch
---

Requirements files whose lines are quoted include options (such as `-r="base.txt"`,
`--requirement="base.txt"`, or `--constraint="pins.txt"`) discover and load their included files,
while unrelated valid TOML files with unknown tables or multiline strings do not trigger include
reads.
