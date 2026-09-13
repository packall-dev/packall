---
"@packall/core": patch
"@packall/registry-npm": patch
"@packall/cli": patch
---

Built with tsdown 0.23, which now emits the type declarations too. Each entry point ships one
bundled `.d.ts` with a declaration map instead of one per source file, and `package.json` gains
a top-level `types` field. The published entry points, `bin` commands and file extensions are
unchanged.
