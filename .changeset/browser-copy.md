---
"@packall/web": patch
---

Implement recursive directory copy in the browser filesystem. `--layout dir` and
`--layout flat` both finish by copying their staging tree into `--out`, and the method
was unimplemented — the run downloaded everything and then failed with "could not write
output tree".

Files are recorded as artifacts by walking the source tree, not the destination: `--out`
defaults to `.`, which already holds whatever the user put there, and walking the
destination offered those files back as though the run had produced them.
